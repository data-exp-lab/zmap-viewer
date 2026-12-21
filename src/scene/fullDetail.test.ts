import { describe, expect, it, vi } from 'vitest';
import type { TriangleMesh } from '@data-exp-lab/formats';
import { createFullDetail, type DetailSource } from './fullDetail';

const mesh = (triangles: number): TriangleMesh => ({ origin: [0, 0, 0], positions: new Float32Array(9), indices: new Uint32Array(3 * triangles) });

/** A source whose load the test settles, and what was done with it. */
function source() {
  const got = { shown: false, hidden: 0, signal: null as AbortSignal | null };
  let resolve!: (m: TriangleMesh) => void;
  let reject!: (e: Error) => void;
  const s: DetailSource = {
    load: (signal) => {
      got.signal = signal;
      return new Promise((ok, fail) => [resolve, reject] = [ok, fail]);
    },
    show: () => (got.shown = true),
    hide: () => {
      got.shown = false;
      got.hidden++;
    },
  };
  return { got, s, resolve: (n: number) => resolve(mesh(n)), reject: (message: string) => reject(new Error(message)) };
}

function setup(limits = {}) {
  const changed: string[] = [];
  const detail = createFullDetail((layer) => changed.push(layer), limits);
  /** Asks for `row` of layer `f` and brings `triangles`. */
  async function full(row: number, triangles = 1) {
    const s = source();
    const done = detail.request('f', row, s.s);
    s.resolve(triangles);
    await done;
    return s;
  }
  return { detail, changed, full };
}

describe('full detail', () => {
  it('shows a mesh once loaded, and goes back', async () => {
    const { detail } = setup();
    const s = source();
    const done = detail.request('f', 0, s.s);
    expect(detail.state('f', 0)).toBe('loading');
    s.resolve(5);
    await done;
    expect(detail.state('f', 0)).toBe('full');
    expect(s.got.shown).toBe(true);
    detail.simplify('f', 0);
    expect(detail.state('f', 0)).toBe('simplified');
    expect(s.got.shown).toBe(false);
  });

  it('allows three features, sending the oldest back', async () => {
    const { detail, full } = setup();
    const first = await full(0);
    await full(1);
    await full(2);
    expect(first.got.shown).toBe(true);
    await full(3);
    expect(first.got.shown).toBe(false);
    expect([0, 1, 2, 3].map((r) => detail.state('f', r))).toEqual(['simplified', 'full', 'full', 'full']);
  });

  it('keeps within the triangle limit, and refuses a feature over it on its own', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { detail, full } = setup({ triangles: 10 });
    const first = await full(0, 6);
    const second = await full(1, 4);
    await full(2, 5);
    expect(first.got.shown).toBe(false);
    expect(second.got.shown).toBe(true);
    const big = await full(3, 11);
    expect(big.got.shown).toBe(false);
    expect(detail.state('f', 3)).toBe('simplified');
    expect(detail.error('f', 3)).toMatch(/over the 10/);
    expect(second.got.shown).toBe(true);
    vi.restoreAllMocks();
  });

  it('leaves the simplified mesh when a request fails, and can be asked again', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { detail, full } = setup();
    const s = source();
    const done = detail.request('f', 0, s.s);
    s.reject('HTTP 500');
    await done;
    expect(detail.state('f', 0)).toBe('simplified');
    expect(detail.error('f', 0)).toBe('HTTP 500');
    expect(s.got).toMatchObject({ shown: false, hidden: 0 });
    await full(0);
    expect(detail.error('f', 0)).toBe('');
    vi.restoreAllMocks();
  });

  it('cancels the requests still loading that are not kept, and forgets a layer', async () => {
    const { detail, full } = setup();
    const loaded = await full(0);
    const a = source();
    const b = source();
    const done = detail.request('f', 1, a.s);
    void detail.request('f', 2, b.s);
    detail.cancel('f', (row) => row === 2);
    expect(a.got.signal!.aborted).toBe(true);
    expect(b.got.signal!.aborted).toBe(false);
    a.resolve(1);
    await done;
    expect(a.got).toMatchObject({ shown: false, hidden: 0 });
    expect(detail.state('f', 0)).toBe('full');
    detail.forget('f');
    expect(b.got.signal!.aborted).toBe(true);
    expect(loaded.got.shown).toBe(false);
    expect(detail.state('f', 2)).toBe('simplified');
  });
});
