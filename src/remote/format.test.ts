import { describe, expect, it } from 'vitest';
import type { RemoteState } from './controller';
import { formatEstimate, statusLine } from './format';

const base: RemoteState<object> = {
  status: 'ready',
  settings: {},
  plan: { estimate: { points: 1_234_000, bytes: 5_000_000 }, overBudget: false, summary: '' },
  progress: null,
  pointCount: null,
  error: null,
};

describe('formatEstimate', () => {
  it('shortens counts and sizes', () => {
    expect(formatEstimate(base.plan!.estimate)).toBe('~1.2M points · ~5 MB');
    expect(formatEstimate({ points: 900, bytes: 0, requests: 1, note: '2 m' })).toBe(
      '~900 points · ~0 B · 1 request · 2 m',
    );
  });
});

describe('statusLine', () => {
  it('shows the estimate, then the count or the error', () => {
    expect(statusLine(base)).toBe('~1.2M points · ~5 MB');
    expect(statusLine({ ...base, status: 'over-budget', pointCount: 3 })).toBe(
      '3 points shown · next ~1.2M points · ~5 MB · over suggested budget',
    );
    expect(statusLine({ ...base, status: 'loaded', pointCount: 1500 })).toBe('1,500 points');
    expect(statusLine({ ...base, status: 'loading', progress: { loaded: 1, total: 4, unit: 'tiles' } })).toBe(
      'Loading… 1 / 4 tiles',
    );
    expect(statusLine({ ...base, status: 'loading', progress: { loaded: 1, total: 4, unit: 'tiles', points: 2500 } })).toBe(
      'Loading… 1 / 4 tiles · 2.5K points',
    );
    expect(statusLine({ ...base, plan: { ...base.plan!, estimateText: '4 tiles' } })).toBe('4 tiles');
    expect(statusLine({ ...base, status: 'error', error: 'HTTP 500' })).toBe('HTTP 500');
  });
});
