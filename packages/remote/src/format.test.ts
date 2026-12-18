import { describe, expect, it } from 'vitest';
import type { RemoteState } from './controller.ts';
import { formatEstimate, NOT_CHECKED, statusLines } from './format.ts';

const base: RemoteState<object> = {
  status: 'ready',
  settings: {},
  plan: {
    estimate: { points: 1_234_000, bytes: 5_000_000, memoryBytes: 54_000_000 },
    overBudget: false,
    budget: 2_000_000,
    summary: '',
  },
  planCurrent: true,
  progress: null,
  loaded: null,
  error: null,
};

const loaded = { points: 1500, memoryBytes: 66_000, description: 'IL_Made_Up (2021) at 2 m' };
const SHOWING = 'Showing: 1,500 points · ~66 kB in memory · IL_Made_Up (2021) at 2 m';

describe('formatEstimate', () => {
  it('shortens counts and sizes', () => {
    expect(formatEstimate(base.plan!.estimate)).toBe('~1.2M points · ~5 MB download · ~54 MB in memory');
    expect(formatEstimate({ points: 900, bytes: 0, requests: 1, note: '2 m' })).toBe(
      '~900 points · ~0 B download · 1 request · 2 m',
    );
  });

  it('marks an upper bound, and leaves out an unknown size', () => {
    expect(formatEstimate({ points: 10, bytes: 340, bytesUpperBound: true })).toBe('~10 points · ≤340 B download');
    expect(formatEstimate({ points: 10 })).toBe('~10 points');
  });
});

describe('statusLines', () => {
  it('says what Fetch will load', () => {
    expect(statusLines(base)).toEqual({ next: 'On Fetch, will load: ~1.2M points · ~5 MB download · ~54 MB in memory' });
    expect(statusLines({ ...base, plan: { ...base.plan!, estimateText: '4 tiles' } }).next).toBe(
      'On Fetch, will load: 4 tiles',
    );
  });

  it('keeps what is shown apart from what Fetch will do', () => {
    expect(statusLines({ ...base, status: 'loaded', loaded })).toEqual({
      current: SHOWING,
      next: 'On Fetch, will load: ~1.2M points · ~5 MB download · ~54 MB in memory',
    });
    expect(statusLines({ ...base, loaded: { points: 3, memoryBytes: 132 } }).current).toBe(
      'Showing: 3 points · ~132 B in memory',
    );
  });

  it('says how far over budget a plan is', () => {
    const plan = { ...base.plan!, estimate: { points: 5_000_000 }, overBudget: true };
    expect(statusLines({ ...base, status: 'over-budget', plan }).next).toBe(
      'On Fetch, will load: ~5M points · 2.5× suggested budget (2M points)',
    );
    expect(statusLines({ ...base, status: 'over-budget', plan: { ...plan, budget: undefined } }).next).toBe(
      'On Fetch, will load: ~5M points · over suggested budget',
    );
  });

  it('says why there is nothing to load', () => {
    for (const note of ['outside data area', 'outside coverage']) {
      const plan = { estimate: { points: 0, bytes: 0, note }, overBudget: false, summary: '' };
      expect(statusLines({ ...base, plan }).next).toBe(`On Fetch: nothing to load (${note})`);
    }
  });

  it('shows planning, loading and errors, keeping what is shown', () => {
    expect(statusLines({ ...base, status: 'planning' }).next).toBe('On Fetch, will load: estimating…');
    expect(statusLines({ ...base, status: 'loading' }).next).toBe('Loading…');
    expect(
      statusLines({ ...base, status: 'loading', loaded, progress: { loaded: 1, total: 4, unit: 'tiles', points: 2500 } }),
    ).toEqual({ current: SHOWING, next: 'Loading: 1 / 4 tiles · 2.5K points' });
    expect(statusLines({ ...base, status: 'error', error: 'HTTP 500' })).toEqual({ next: 'HTTP 500' });
    expect(statusLines({ ...base, status: 'error', error: 'HTTP 500', loaded })).toEqual({
      current: SHOWING,
      next: 'HTTP 500',
    });
  });

  it('says when nothing is estimated yet', () => {
    expect(statusLines({ ...base, status: 'idle', plan: null, planCurrent: false })).toEqual({
      next: 'Not estimated yet',
    });
  });

  it('says when a plan that is not live is stale', () => {
    const stale = { ...base, planCurrent: false };
    expect(statusLines(stale, { livePlanning: false })).toEqual({ next: NOT_CHECKED });
    expect(NOT_CHECKED).toBe('Not checked for this view — click "Check points in view"');
    expect(statusLines({ ...stale, status: 'loaded', loaded }, { livePlanning: false })).toEqual({
      current: SHOWING,
      next: NOT_CHECKED,
    });
    expect(statusLines({ ...stale, status: 'planning' }, { livePlanning: false }).next).toBe(
      'On Fetch, will load: estimating…',
    );
    expect(statusLines(stale).next).toBe('On Fetch, will load: ~1.2M points · ~5 MB download · ~54 MB in memory');
  });
});
