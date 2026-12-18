import { describe, expect, it } from 'vitest';
import { colorRanges, unionRange, type ScaleMember } from './colorScale.ts';

const surfaces: ScaleMember = { own: [0, 1000], contributes: [200, 800] };
const dem: ScaleMember = { own: [500, 900], contributes: [500, 900] };
const lidar: ScaleMember = { own: [600, 1200], contributes: [600, 1200] };

describe('colorRanges', () => {
  it('gives every taking part member the range covering their contributions', () => {
    expect(colorRanges([surfaces, dem, lidar], true)).toEqual([
      [200, 1200],
      [200, 1200],
      [200, 1200],
    ]);
  });

  it('keeps own ranges when not shared', () => {
    expect(colorRanges([surfaces, dem, lidar], false)).toEqual([
      [0, 1000],
      [500, 900],
      [600, 1200],
    ]);
  });

  it('leaves members that do not take part on their own range', () => {
    const unitColored: ScaleMember = { own: [0, 1000], contributes: null };
    const hidden: ScaleMember = { own: [600, 1200], contributes: null };
    expect(colorRanges([unitColored, dem, hidden, { ...lidar, contributes: [100, 300] }], true)).toEqual([
      [0, 1000],
      [100, 900],
      [600, 1200],
      [100, 900],
    ]);
  });

  it('shares nothing with fewer than two members taking part', () => {
    expect(colorRanges([surfaces, { own: null, contributes: null }], true)).toEqual([[0, 1000], null]);
    expect(colorRanges([], true)).toEqual([]);
  });
});

describe('unionRange', () => {
  it('covers every range and skips nulls', () => {
    expect(unionRange([[10, 20], null, [-5, 12]])).toEqual([-5, 20]);
  });

  it('is null without ranges', () => {
    expect(unionRange([])).toBeNull();
    expect(unionRange([null, null])).toBeNull();
  });
});
