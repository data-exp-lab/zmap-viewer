import { describe, expect, it } from 'vitest';
import { gridExtent, gridStats, sampleGrid, type RegularGrid } from './grid.ts';

// z = x + 10 y on a 3 x 3 grid with one empty node.
const grid: RegularGrid = {
  nx: 3,
  ny: 3,
  xmin: 100,
  ymin: 200,
  dx: 10,
  dy: 10,
  values: Float32Array.from({ length: 9 }, (_, k) => (k === 8 ? NaN : (k % 3) + 10 * Math.floor(k / 3))),
};

describe('RegularGrid', () => {
  it('has stats and an extent', () => {
    expect(gridStats(grid)).toEqual({ zmin: 0, zmax: 21, nullCount: 1 });
    expect(gridExtent(grid)).toEqual([100, 120, 200, 220]);
  });

  it('samples as the scene draws it: exact on a plane, null outside or next to an empty node', () => {
    expect(sampleGrid(grid, 105, 203)?.z).toBeCloseTo(0.5 + 3);
    expect(sampleGrid(grid, 103, 207)?.z).toBeCloseTo(0.3 + 7);
    expect(sampleGrid(grid, 104, 206)).toMatchObject({ i: 0, j: 0, nearest: { i: 0, j: 1 } });
    expect(sampleGrid(grid, 99, 205)).toBeNull();
    expect(sampleGrid(grid, 115, 215)).toBeNull();
    expect(sampleGrid(grid, 120, 200)?.z).toBeCloseTo(2);
  });
});
