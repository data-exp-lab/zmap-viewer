import type { Footprint } from '../scene/footprint';
import type { PointCloudData } from '../scene/pointCloud';
import type { Progress, RemoteContext, RemotePlan, RemoteSource, SettingField, SettingValue } from './types';

export const REPLAN_DEBOUNCE_MS = 300;

export type RemoteStatus = 'idle' | 'planning' | 'ready' | 'over-budget' | 'loading' | 'loaded' | 'error';

export interface RemoteState<S> {
  status: RemoteStatus;
  settings: S;
  /** Latest plan; may describe an earlier view while a new one is pending. */
  plan: RemotePlan | null;
  progress: Progress | null;
  /** Points held by the layer, or null before the first successful fetch. */
  pointCount: number | null;
  error: string | null;
}

export interface RemoteView {
  footprint: Footprint;
  ctx: RemoteContext;
}

export interface RemoteControllerOptions<S extends object> {
  source: RemoteSource<S>;
  layer: { setData(data: PointCloudData): void };
  /** Null while the view or the coordinate system is not available. */
  getView: () => RemoteView | null;
  onChange?: (state: RemoteState<S>) => void;
  debounceMs?: number;
}

interface Planned {
  plan: RemotePlan;
  ctx: RemoteContext;
  /** View and settings version the plan was made for. */
  version: number;
}

/** A usable value for `field`: the default for the wrong type or a blank input, numbers clamped to range. */
export function coerceSetting(field: SettingField, value: unknown): SettingValue {
  if (field.type === 'checkbox') return typeof value === 'boolean' ? value : field.default;
  if (typeof value !== 'number' || !Number.isFinite(value)) return field.default;
  return Math.min(Math.max(value, field.min ?? -Infinity), field.max ?? Infinity);
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Drives one remote source: plans for the current view while active, and fetches only on
 * `refresh`. View and settings changes during a refresh are planned after it finishes.
 */
export class RemoteLayerController<S extends object> {
  private current: RemoteState<S>;
  private planned: Planned | null = null;
  /** Counts view and settings changes. */
  private version = 0;
  private active = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private planJob: AbortController | null = null;
  private refreshJob: AbortController | null = null;
  private readonly options: RemoteControllerOptions<S>;

  constructor(options: RemoteControllerOptions<S>) {
    this.options = options;
    this.current = {
      status: 'idle',
      settings: { ...options.source.defaultSettings },
      plan: null,
      progress: null,
      pointCount: null,
      error: null,
    };
  }

  get state(): RemoteState<S> {
    return this.current;
  }

  /** Inactive (hidden) layers do not plan. A running refresh is not affected. */
  setActive(active: boolean): void {
    if (active === this.active) return;
    this.active = active;
    if (!active) {
      this.stopPlanning();
      if (this.current.status === 'planning' && !this.refreshJob) this.update({ status: this.settledStatus() });
    } else if (this.isStale() && !this.refreshJob) {
      void this.replan();
    }
  }

  /** Call when a camera interaction ends or the view changes otherwise. */
  viewChanged(): void {
    this.version++;
    if (this.refreshJob) return;
    this.stopPlanning();
    if (!this.active) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.replan();
    }, this.options.debounceMs ?? REPLAN_DEBOUNCE_MS);
  }

  setSetting(key: string, value: unknown): void {
    const field = this.options.source.settingsSchema.find((f) => f.key === key);
    if (!field) return;
    this.update({ settings: { ...this.current.settings, [key]: coerceSetting(field, value) } });
    this.viewChanged();
  }

  /**
   * Fetches for the current view and replaces the layer's data, aborting any earlier refresh.
   * An over-budget plan is only fetched with `confirmed`, which does not carry over to a new plan.
   */
  async refresh({ confirmed = false } = {}): Promise<void> {
    this.refreshJob?.abort();
    this.stopPlanning();
    const job = new AbortController();
    this.refreshJob = job;
    try {
      if (this.isStale()) {
        confirmed = false;
        this.update({ status: 'planning', error: null, progress: null });
        const planned = await this.makePlan(job.signal);
        if (job.signal.aborted) return;
        if (!planned) throw new Error('The view or coordinate system is not ready');
        this.usePlan(planned);
      }
      const { plan, ctx } = this.planned!;
      if (plan.overBudget && !confirmed) {
        this.update({ status: 'over-budget', error: null, progress: null });
        return;
      }
      this.update({ status: 'loading', error: null, progress: null });
      const data = await this.options.source.fetch(plan, ctx, job.signal, (progress) => {
        if (!job.signal.aborted) this.update({ progress });
      });
      if (job.signal.aborted) return;
      this.options.layer.setData(data);
      this.update({ status: 'loaded', pointCount: data.elevations.length, progress: null });
    } catch (err) {
      if (!job.signal.aborted) this.update({ status: 'error', error: message(err), progress: null });
    } finally {
      // A superseded or cancelled job no longer owns the controller.
      if (this.refreshJob === job) {
        this.refreshJob = null;
        if (this.current.status !== 'error') this.replanIfStale();
      }
    }
  }

  cancel(): void {
    if (!this.refreshJob) return;
    this.refreshJob.abort();
    this.refreshJob = null;
    this.update({ status: this.settledStatus(), progress: null });
    this.replanIfStale();
  }

  dispose(): void {
    this.active = false;
    this.stopPlanning();
    this.refreshJob?.abort();
    this.refreshJob = null;
  }

  private async replan(): Promise<void> {
    this.stopPlanning();
    const job = new AbortController();
    this.planJob = job;
    this.update({ status: 'planning', error: null });
    try {
      const planned = await this.makePlan(job.signal);
      if (job.signal.aborted) return;
      if (planned) this.usePlan(planned);
      this.update({ status: this.settledStatus() });
    } catch (err) {
      if (job.signal.aborted) return;
      this.planned = null;
      this.update({ status: 'error', error: message(err), plan: null });
    }
  }

  private async makePlan(signal: AbortSignal): Promise<Planned | null> {
    const view = this.options.getView();
    if (!view) return null;
    const { version } = this;
    const plan = await this.options.source.plan(view.footprint, { ...this.current.settings }, view.ctx, signal);
    return { plan, ctx: view.ctx, version };
  }

  private isStale(): boolean {
    return this.planned?.version !== this.version;
  }

  private replanIfStale(): void {
    if (this.active && this.isStale()) this.viewChanged();
  }

  private usePlan(planned: Planned): void {
    this.planned = planned;
    this.update({ plan: planned.plan });
  }

  private stopPlanning(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.planJob?.abort();
    this.planJob = null;
  }

  private settledStatus(): RemoteStatus {
    if (this.planned) return this.planned.plan.overBudget ? 'over-budget' : 'ready';
    return this.current.pointCount === null ? 'idle' : 'loaded';
  }

  private update(patch: Partial<RemoteState<S>>): void {
    this.current = { ...this.current, ...patch };
    this.options.onChange?.(this.current);
  }
}
