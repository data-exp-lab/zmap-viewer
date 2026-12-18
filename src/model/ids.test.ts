import { describe, expect, it } from 'vitest';
import { freeId, freeNumber } from './ids';

describe('free names', () => {
  it('numbers from a start, past the taken ones', () => {
    expect(freeNumber((n) => `chart_${n}`, new Set(['chart_1', 'chart_2', 'chart_4']))).toBe(3);
    expect(freeNumber((n) => `q_${n}`, new Set(['q_3']), 3)).toBe(4);
    expect(freeNumber((n) => `a-${n}`, (s) => s === 'a-1')).toBe(2);
  });

  it('keeps a free base, else numbers it from 2', () => {
    expect(freeId('table', new Set())).toBe('table');
    expect(freeId('table', new Set(['table', 'table_2']))).toBe('table_3');
  });
});
