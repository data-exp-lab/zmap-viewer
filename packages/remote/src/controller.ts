import type { Footprint } from '@data-exp-lab/geo';
import { layerDataSize, type LayerData } from '@data-exp-lab/layers';
import {
  POINT_MEMORY_BYTES,
  type Progress,
  type RemoteContext,
  type RemotePlan,
  type RemoteSource,
  type SettingField,
  type SettingValue,
} from './types.ts';

export const REPLAN_DEBOUNCE_MS = 300;

export type RemoteStatus = 'idle' | 'planning' | 'ready' | 'over-budget' | 'loading' | 'loaded' | 'error';

/** What the layer shows, from the last successful fetch. */
export interface LoadedSummary {
  points: number;
  memoryBytes: number;
  /** The plan's `contentText`. */
  description?: string;
}

export interface RemoteState<S> {
  status: RemoteStatus;
  settings: S;
  /** Latest plan; may describe an earlier view or settings, see `planCurrent`. */
  plan: RemotePlan | null;
  /** Whether `plan` was made for the current view and settings. */
  planCurrent: boolean;
  progress: Progress | null;
  /** Null before the first successful fetch. */
  loaded: LoadedSummary | null;
  error: string | null;
}

export interface RemoteView {
  footprint: Footprint;
  ctx: RemoteContext;
}

export interface RemoteControllerOptions<S extends object> {
  source: RemoteSource<S>;
  layer: { setData(data: LayerData): void };
  /** Null while the view or the coordinate system is not available. */
  getView: () => RemoteView | null;
  onChange?: (state: RemoteState<S>) => void;
  debounceMs?: number;
}

interface Planned<S> {
  plan: RemotePlan;
  ctx: RemoteContext;
  /** The view footprint and settings it was planned for. */
  footprint: Footprint;
  settings: S;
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
 * Drives one remote source. A source with `livePlanning` plans for the current view while
 * active; any source plans on `check` and `fetch`. Data is fetched only on `fetch`. View and
 * settings changes during a fetch are planned after it finishes.
 */
export class RemoteLayerController<S extends object> {
  private current: RemoteState<S>;
  private planned: Planned<S> | null = null;
  private loadedFor: { footprint: Footprint; settings: S } | null = null;
  /** Counts view and settings changes. */
  private version = 0;
  private active = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private planJob: AbortController | null = null;
  private fetchJob: AbortController | null = null;
  private readonly options: RemoteControllerOptions<S>;

  constructor(options: RemoteControllerOptions<S>) {
    this.options = options;
    this.current = {
      status: 'idle',
      settings: { ...options.source.defaultSettings },
      plan: null,
      planCurrent: false,
      progress: null,
      loaded: null,
      error: null,
    };
  }

  get state(): RemoteState<S> {
    return this.current;
  }

  /** The footprint and settings the data now in the layer was fetched for; null before a fetch. */
  get fetchedFor(): { footprint: Footprint; settings: S } | null {
    return this.loadedFor;
  }

  /** Inactive (hidden) layers do not plan by themselves. A running fetch is not affected. */
  setActive(active: boolean): void {
    if (active === this.active) return;
    this.active = active;
    if (!active) {
      this.stopPlanning();
      if (this.current.status === 'planning' && !this.fetchJob) this.update({ status: this.settledStatus() });
    } else if (this.livePlanning && this.isStale() && !this.fetchJob) {
      void this.replan();
    }
  }

  /** Call when a camera interaction ends or the view changes otherwise. Marks the plan stale. */
  viewChanged(): void {
    this.version++;
    if (this.fetchJob) {
      this.update({});
      return;
    }
    this.stopPlanning();
    // A live source keeps showing `planning` until the debounced plan; a check for the earlier view is just dropped.
    const dropped = this.current.status === 'planning' && !(this.active && this.livePlanning);
    this.update(dropped ? { status: this.settledStatus() } : {});
    this.scheduleReplan();
  }

  /** Plans for the current view now, without fetching. Does nothing during a fetch. */
  async check(): Promise<void> {
    if (this.fetchJob) return;
    await this.replan();
  }

  setSetting(key: string, value: unknown): void {
    const field = this.options.source.settingsSchema.find((f) => f.key === key);
    if (!field) return;
    this.update({ settings: { ...this.current.settings, [key]: coerceSetting(field, value) } });
    this.viewChanged();
  }

  /**
   * Fetches for the current view and replaces the layer's data, aborting any earlier fetch. A
   * stale plan is made again first. An over-budget plan is only fetched with `confirmed`, which
   * does not carry over to a new plan.
   */
  async fetch({ confirmed = false } = {}): Promise<void> {
    this.fetchJob?.abort();
    this.stopPlanning();
    const job = new AbortController();
    this.fetchJob = job;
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
      this.loadedFor = { footprint: this.planned!.footprint, settings: { ...this.planned!.settings } };
      const points = layerDataSize(data);
      const loaded: LoadedSummary = {
        points,
        memoryBytes: points * POINT_MEMORY_BYTES,
        ...(plan.contentText && { description: plan.contentText }),
      };
      this.update({ status: 'loaded', loaded, progress: null });
    } catch (err) {
      if (!job.signal.aborted) this.update({ status: 'error', error: message(err), progress: null });
    } finally {
      // A superseded or cancelled job no longer owns the controller.
      if (this.fetchJob === job) {
        this.fetchJob = null;
        if (this.current.status !== 'error') this.replanIfStale();
      }
    }
  }

  cancel(): void {
    if (!this.fetchJob) {
      if (this.current.status === 'planning') {
        this.stopPlanning();
        this.update({ status: this.settledStatus() });
      }
      return;
    }
    this.fetchJob.abort();
    this.fetchJob = null;
    this.update({ status: this.settledStatus(), progress: null });
    this.replanIfStale();
  }

  dispose(): void {
    this.active = false;
    this.stopPlanning();
    this.fetchJob?.abort();
    this.fetchJob = null;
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

  private async makePlan(signal: AbortSignal): Promise<Planned<S> | null> {
    const view = this.options.getView();
    if (!view) return null;
    const { version } = this;
    const settings = { ...this.current.settings };
    const plan = await this.options.source.plan(view.footprint, settings, view.ctx, signal);
    return { plan, ctx: view.ctx, version, footprint: view.footprint, settings };
  }

  private isStale(): boolean {
    return this.planned?.version !== this.version;
  }

  private get livePlanning(): boolean {
    return this.options.source.livePlanning;
  }

  private scheduleReplan(): void {
    if (!this.active || !this.livePlanning) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.replan();
    }, this.options.debounceMs ?? REPLAN_DEBOUNCE_MS);
  }

  private replanIfStale(): void {
    if (this.isStale()) this.scheduleReplan();
  }

  private usePlan(planned: Planned<S>): void {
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
    return this.current.loaded === null ? 'idle' : 'loaded';
  }

  private update(patch: Partial<RemoteState<S>>): void {
    this.current = { ...this.current, ...patch, planCurrent: !this.isStale() };
    this.options.onChange?.(this.current);
  }
}
