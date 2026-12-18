import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Footprint } from '@data-exp-lab/geo';
import { layerDataSize, type LayerData } from '@data-exp-lab/layers';
import { coerceSetting, RemoteLayerController, type RemoteView } from './controller.ts';
import { POINT_MEMORY_BYTES, type Progress, type RemotePlan, type RemoteSource, type SettingField } from './types.ts';

interface Settings {
  spacing: number;
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(err: Error): void;
  signal: AbortSignal;
}

/** Like `fetch`, the promise rejects when its signal aborts. */
function deferred<T>(signal: AbortSignal): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  return { promise, resolve, reject, signal };
}

const schema: SettingField[] = [{ key: 'spacing', label: 'Spacing', type: 'number', min: 1, max: 100, default: 10 }];

class FakeSource implements RemoteSource<Settings> {
  readonly id = 'fake';
  readonly label = 'Fake';
  readonly attribution = 'none';
  readonly settingsSchema = schema;
  readonly defaultSettings = { spacing: 10 };
  livePlanning = true;

  overBudget = false;
  planError: Error | null = null;
  /** When set, `plan` waits to be resolved through `plans`. */
  holdPlans = false;
  readonly plans: Deferred<RemotePlan>[] = [];
  readonly planSettings: Settings[] = [];
  readonly kind = 'points' as const;
  readonly fetches: (Deferred<LayerData> & { onProgress: (p: Progress) => void })[] = [];

  planResult(): RemotePlan {
    return {
      estimate: { points: 5 },
      overBudget: this.overBudget,
      summary: `plan ${this.planSettings.length}`,
      contentText: 'fake at 1 m',
    };
  }

  plan(_fp: Footprint, settings: Settings, _ctx: unknown, signal: AbortSignal): Promise<RemotePlan> {
    this.planSettings.push(settings);
    const d = deferred<RemotePlan>(signal);
    this.plans.push(d);
    if (this.planError) d.reject(this.planError);
    else if (!this.holdPlans) d.resolve(this.planResult());
    return d.promise;
  }

  fetch(
    _plan: RemotePlan,
    _ctx: unknown,
    signal: AbortSignal,
    onProgress: (p: Progress) => void,
  ): Promise<LayerData> {
    const d = deferred<LayerData>(signal);
    this.fetches.push({ ...d, onProgress });
    return d.promise;
  }
}

function cloud(n: number): LayerData {
  return { kind: 'points', points: { positions: new Float32Array(3 * n), elevations: new Float32Array(n), origin: [0, 0, 0] } };
}

const flush = () => vi.advanceTimersByTimeAsync(0);
const debounce = () => vi.advanceTimersByTimeAsync(300);

function setup({ livePlanning = true } = {}) {
  const source = new FakeSource();
  source.livePlanning = livePlanning;
  const setData = vi.fn<(data: LayerData) => void>();
  const view = { footprint: {}, ctx: {} } as RemoteView;
  const getView = vi.fn<() => RemoteView | null>(() => view);
  const controller = new RemoteLayerController({ source, layer: { setData }, getView });
  const status = () => controller.state.status;
  /** Starts a fetch and lets it reach the source's `fetch`. */
  const start = async (options?: { confirmed: boolean }) => {
    const done = controller.fetch(options);
    await flush();
    return { done };
  };
  const load = async (n: number) => {
    const { done } = await start();
    source.fetches.at(-1)!.resolve(cloud(n));
    await done;
  };
  return { source, setData, getView, controller, status, start, load };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('planning', () => {
  it('does nothing until active, and never fetches by itself', async () => {
    const { source, controller, status } = setup();
    controller.viewChanged();
    await debounce();
    expect(source.plans).toHaveLength(0);
    expect(status()).toBe('idle');

    controller.setActive(true);
    await flush();
    expect(status()).toBe('ready');
    expect(controller.state.plan?.estimate.points).toBe(5);
    expect(source.fetches).toHaveLength(0);
  });

  it('debounces view and settings changes', async () => {
    const { source, controller } = setup();
    controller.setActive(true);
    await flush();
    controller.viewChanged();
    await vi.advanceTimersByTimeAsync(200);
    controller.setSetting('spacing', 20);
    await vi.advanceTimersByTimeAsync(200);
    expect(source.plans).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(source.planSettings).toEqual([{ spacing: 10 }, { spacing: 20 }]);
  });

  it('aborts a stale plan', async () => {
    const { source, controller, status } = setup();
    source.holdPlans = true;
    controller.setActive(true);
    controller.viewChanged();
    expect(source.plans[0].signal.aborted).toBe(true);
    await debounce();
    expect(status()).toBe('planning');
    source.plans[1].resolve(source.planResult());
    await flush();
    expect(status()).toBe('ready');
    expect(controller.state.error).toBeNull();
  });

  it('stops without an error when deactivated', async () => {
    const { source, controller, status } = setup();
    source.holdPlans = true;
    controller.setActive(true);
    controller.setActive(false);
    await flush();
    expect(source.plans[0].signal.aborted).toBe(true);
    expect(status()).toBe('idle');
  });

  it('surfaces plan errors', async () => {
    const { source, controller, status } = setup();
    source.planError = new Error('no coverage');
    controller.setActive(true);
    await flush();
    expect(status()).toBe('error');
    expect(controller.state.error).toBe('no coverage');
    await controller.fetch();
    expect(controller.state.error).toBe('no coverage');
    expect(source.fetches).toHaveLength(0);
  });
});

describe('fetch', () => {
  it('replaces the data and reports progress', async () => {
    const { source, setData, controller, status, start, load } = setup();
    await load(3);
    expect(status()).toBe('loaded');
    expect(controller.state.loaded).toEqual({ points: 3, memoryBytes: 3 * POINT_MEMORY_BYTES, description: 'fake at 1 m' });

    const { done } = await start();
    source.fetches[1].onProgress({ loaded: 1, total: 2 });
    expect(status()).toBe('loading');
    expect(controller.state.progress).toEqual({ loaded: 1, total: 2 });
    source.fetches[1].resolve(cloud(7));
    await done;
    expect(setData.mock.calls.map(([d]) => layerDataSize(d))).toEqual([3, 7]);
    expect(controller.state.loaded?.points).toBe(7);
    expect(controller.state.progress).toBeNull();
  });

  it('aborts the first fetch when called again', async () => {
    const { source, setData, controller, status, start } = setup();
    const first = await start();
    const second = await start();
    await first.done;
    expect(source.fetches[0].signal.aborted).toBe(true);
    expect(status()).toBe('loading');
    expect(controller.state.error).toBeNull();

    // A source that ignores the abort must not win either.
    source.fetches[0].resolve(cloud(1));
    source.fetches[1].resolve(cloud(2));
    await second.done;
    expect(setData).toHaveBeenCalledTimes(1);
    expect(controller.state.loaded?.points).toBe(2);
  });

  it('does not set an error when cancelled', async () => {
    const { source, setData, controller, status, start } = setup();
    const { done } = await start();
    controller.cancel();
    await done;
    expect(source.fetches[0].signal.aborted).toBe(true);
    expect(status()).toBe('ready');
    expect(controller.state.error).toBeNull();
    expect(setData).not.toHaveBeenCalled();
  });

  it('plans again after a plan is cancelled', async () => {
    const { source, controller, status } = setup();
    source.holdPlans = true;
    const done = controller.fetch();
    controller.cancel();
    await done;
    expect(status()).toBe('idle');
    source.holdPlans = false;
    void controller.fetch();
    await flush();
    expect(source.plans).toHaveLength(2);
    expect(status()).toBe('loading');
  });

  it('requires confirmation over budget', async () => {
    const { source, controller, status, start } = setup();
    source.overBudget = true;
    controller.setActive(true);
    await flush();
    expect(status()).toBe('over-budget');
    await controller.fetch();
    expect(source.fetches).toHaveLength(0);
    expect(status()).toBe('over-budget');

    const { done } = await start({ confirmed: true });
    expect(status()).toBe('loading');
    source.fetches[0].resolve(cloud(1));
    await done;
    expect(status()).toBe('loaded');
  });

  it('does not apply a confirmation to a plan for a changed view', async () => {
    const { source, controller, status } = setup();
    source.overBudget = true;
    controller.setActive(true);
    await flush();
    controller.viewChanged();
    await controller.fetch({ confirmed: true });
    expect(source.plans).toHaveLength(2);
    expect(source.fetches).toHaveLength(0);
    expect(status()).toBe('over-budget');
  });

  it('keeps the previous data on a fetch error', async () => {
    const { source, setData, controller, status, start, load } = setup();
    await load(3);
    const { done } = await start();
    source.fetches[1].reject(new Error('HTTP 500'));
    await done;
    expect(status()).toBe('error');
    expect(controller.state.error).toBe('HTTP 500');
    expect(controller.state.loaded?.points).toBe(3);
    expect(setData).toHaveBeenCalledTimes(1);
  });

  it('plans a changed view first, and again after a change during the fetch', async () => {
    const { source, controller, status, start } = setup();
    controller.setActive(true);
    await flush();
    controller.viewChanged();
    const { done } = await start();
    expect(source.plans).toHaveLength(2);

    controller.viewChanged();
    await debounce();
    expect(source.plans).toHaveLength(2);
    expect(source.fetches[0].signal.aborted).toBe(false);
    source.fetches[0].resolve(cloud(4));
    await done;
    await debounce();
    expect(source.plans).toHaveLength(3);
    expect(status()).toBe('ready');
    expect(controller.state.loaded?.points).toBe(4);
  });

  it('reports a view that is not ready', async () => {
    const { getView, controller, status } = setup();
    getView.mockReturnValue(null);
    await controller.fetch();
    expect(status()).toBe('error');
    expect(controller.state.error).toMatch(/not ready/);
  });
});

describe('planning on request', () => {
  it('never plans on view changes, but marks the plan stale', async () => {
    const { source, controller, status } = setup({ livePlanning: false });
    controller.setActive(true);
    controller.viewChanged();
    controller.setSetting('spacing', 20);
    await debounce();
    expect(source.plans).toHaveLength(0);
    expect(status()).toBe('idle');
    expect(controller.state.planCurrent).toBe(false);

    await controller.check();
    expect(controller.state.planCurrent).toBe(true);
    controller.viewChanged();
    await debounce();
    expect(source.plans).toHaveLength(1);
    expect(controller.state.planCurrent).toBe(false);
    expect(controller.state.plan?.summary).toBe('plan 1');
  });

  it('plans once on check and never fetches', async () => {
    const { source, controller, status } = setup({ livePlanning: false });
    await controller.check();
    await debounce();
    expect(source.plans).toHaveLength(1);
    expect(source.fetches).toHaveLength(0);
    expect(status()).toBe('ready');

    source.overBudget = true;
    controller.viewChanged();
    await controller.check();
    expect(source.plans).toHaveLength(2);
    expect(status()).toBe('over-budget');
    expect(source.fetches).toHaveLength(0);
  });

  it('plans a stale view, then fetches, on fetch', async () => {
    const { source, controller, status, start } = setup({ livePlanning: false });
    controller.setActive(true);
    await controller.check();
    controller.viewChanged();
    const { done } = await start();
    expect(source.plans).toHaveLength(2);
    expect(source.fetches).toHaveLength(1);
    source.fetches[0].resolve(cloud(2));
    await done;
    expect(status()).toBe('loaded');
    expect(controller.state.planCurrent).toBe(true);
  });

  it('does not plan again after a fetch during which the view changed', async () => {
    const { source, controller, start } = setup({ livePlanning: false });
    controller.setActive(true);
    const { done } = await start();
    controller.viewChanged();
    source.fetches[0].resolve(cloud(2));
    await done;
    await debounce();
    expect(source.plans).toHaveLength(1);
    expect(controller.state.planCurrent).toBe(false);
  });

  it('drops a running check when the view changes or on cancel', async () => {
    const { source, controller, status } = setup({ livePlanning: false });
    source.holdPlans = true;
    void controller.check();
    expect(status()).toBe('planning');
    controller.viewChanged();
    expect(source.plans[0].signal.aborted).toBe(true);
    expect(status()).toBe('idle');

    void controller.check();
    controller.cancel();
    expect(source.plans[1].signal.aborted).toBe(true);
    expect(status()).toBe('idle');
  });

  it('keeps the plan current with live planning', async () => {
    const { controller } = setup();
    controller.setActive(true);
    await flush();
    expect(controller.state.planCurrent).toBe(true);
    controller.viewChanged();
    expect(controller.state.planCurrent).toBe(false);
    await debounce();
    expect(controller.state.planCurrent).toBe(true);
  });
});

describe('coerceSetting', () => {
  it('clamps numbers and falls back to the default', () => {
    expect(coerceSetting(schema[0], 500)).toBe(100);
    expect(coerceSetting(schema[0], 0)).toBe(1);
    expect(coerceSetting(schema[0], '')).toBe(10);
    expect(coerceSetting({ key: 'a', label: 'A', type: 'checkbox', default: true }, false)).toBe(false);
  });
});

describe('fetchedFor', () => {
  it('is the view and settings of the data in the layer, not of a later plan', async () => {
    const { controller, getView, load, start, source } = setup({ livePlanning: false });
    expect(controller.fetchedFor).toBeNull();
    const first = { footprint: { center: [1, 2] }, ctx: {} } as unknown as RemoteView;
    getView.mockReturnValue(first);
    await load(3);
    expect(controller.fetchedFor?.footprint).toBe(first.footprint);
    expect(controller.fetchedFor?.settings).toEqual({ spacing: 10 });
    // A fetch for another view that is still running leaves it as it was.
    getView.mockReturnValue({ footprint: { center: [5, 6] }, ctx: {} } as unknown as RemoteView);
    controller.viewChanged();
    await start();
    expect(controller.fetchedFor?.footprint).toBe(first.footprint);
    source.fetches.at(-1)!.resolve(cloud(1));
    await flush();
    expect(controller.fetchedFor?.footprint).toEqual({ center: [5, 6] });
  });
});
