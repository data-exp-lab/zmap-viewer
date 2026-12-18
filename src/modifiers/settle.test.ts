import { afterEach, describe, expect, it, vi } from 'vitest';
import { Coalesced, ObjectTokens, rerunOnChange, type RerunSources } from './settle';

describe('coalesced runs', () => {
  it('runs once more for any number of calls made while it runs', async () => {
    let release: () => void = () => undefined;
    let runs = 0;
    const c = new Coalesced(async () => {
      runs++;
      if (runs === 1) await new Promise<void>((r) => (release = r));
    });
    const first = c.run();
    const second = c.run();
    const third = c.run();
    expect(second).toBe(first);
    expect(third).toBe(first);
    release();
    await first;
    expect(runs).toBe(2);
  });

  it('runs again when its work asks, and not after stop', async () => {
    let runs = 0;
    const c: Coalesced = new Coalesced(async () => {
      runs++;
      if (runs < 3) c.runAgain();
    });
    await c.run();
    expect(runs).toBe(3);
    c.stop();
    expect(c.isStopped).toBe(true);
  });

  it('gives each object one token', () => {
    const t = new ObjectTokens();
    const a = {};
    expect(t.of(a)).toBe(t.of(a));
    expect(t.of({})).not.toBe(t.of(a));
  });
});

describe('rerunning on change', () => {
  afterEach(() => vi.useRealTimers());

  function sources(): RerunSources<{ n: number }> & { setStatus(s: { phase: string; layers: unknown; tables: unknown }): void; setDoc(d: { n: number }): void } {
    let status = { phase: 'loading', layers: [] as unknown, tables: [] as unknown };
    let doc = { n: 0 };
    const statusListeners = new Set<(s: typeof status) => void>();
    const docListeners = new Set<(d: { n: number }) => void>();
    return {
      status: () => status,
      onStatus: (l) => (statusListeners.add(l), () => statusListeners.delete(l)),
      doc: () => doc,
      subscribe: (l) => (docListeners.add(l), () => docListeners.delete(l)),
      setStatus(s) {
        status = s;
        for (const l of statusListeners) l(s);
      },
      setDoc(d) {
        doc = d;
        for (const l of docListeners) l(d);
      },
    };
  }

  it('checks once ready, after the changes settle, and only for changes it cares about', () => {
    vi.useFakeTimers();
    const s = sources();
    const check = vi.fn();
    const r = rerunOnChange(s, check, (d, before) => d.n !== before.n, 30);
    s.setStatus({ phase: 'loading', layers: [], tables: [] });
    vi.advanceTimersByTime(50);
    expect(check).not.toHaveBeenCalled();
    s.setStatus({ phase: 'ready', layers: [], tables: [] });
    s.setDoc({ n: 1 });
    vi.advanceTimersByTime(50);
    expect(check).toHaveBeenCalledTimes(1);
    const same = s.status() as { phase: string; layers: unknown; tables: unknown };
    s.setStatus(same);
    s.setDoc({ n: 1 });
    vi.advanceTimersByTime(50);
    expect(check).toHaveBeenCalledTimes(1);
    r.stop();
    s.setDoc({ n: 2 });
    vi.advanceTimersByTime(50);
    expect(check).toHaveBeenCalledTimes(1);
  });
});
