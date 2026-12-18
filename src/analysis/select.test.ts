import { describe, expect, it } from 'vitest';
import type { RegularGrid } from '@data-exp-lab/formats';
import { validateSelection, MAX_RING_VERTICES, type Selection } from '../model/selection';
import { gridMask, maskedStats, pointsMask, selectionContains } from './select';

// 4 x 3 nodes, x 0..30, y 0..20; z = node index; node (3, 2) empty.
const grid: RegularGrid = { nx: 4, ny: 3, xmin: 0, ymin: 0, dx: 10, dy: 10, values: Float32Array.from({ length: 12 }, (_, k) => (k === 11 ? NaN : k)) };
const ones = (m: Uint8Array) => [...m.keys()].filter((k) => m[k]);

describe('selections', () => {
  it('checks untrusted input', () => {
    expect(validateSelection({ kind: 'box', xmin: 0, ymin: 0, xmax: 1, ymax: 1 })).toEqual({ kind: 'box', xmin: 0, ymin: 0, xmax: 1, ymax: 1 });
    for (const bad of [
      null,
      { kind: 'circle' },
      { kind: 'point', x: 0 },
      { kind: 'point', x: 0, y: Infinity },
      { kind: 'point', x: 0, y: 0, layer: 'a' },
      { kind: 'box', xmin: 1, ymin: 0, xmax: 0, ymax: 1 },
      { kind: 'polygon', ring: [[0, 0], [1, 1]] },
      { kind: 'polygon', ring: [[0, 0], [1, 1], ['a', 2]] },
      { kind: 'polygon', ring: Array.from({ length: MAX_RING_VERTICES + 1 }, (_, i) => [i, i % 2]) },
    ]) {
      expect(() => validateSelection(bad)).toThrow(/selection/);
    }
  });

  it('tests points against boxes and polygons (even-odd)', () => {
    const tri: Selection = { kind: 'polygon', ring: [[0, 0], [10, 0], [0, 10]] };
    expect(selectionContains(tri, 2, 2)).toBe(true);
    expect(selectionContains(tri, 8, 8)).toBe(false);
    expect(selectionContains({ kind: 'point', x: 2, y: 2 }, 2, 2)).toBe(false);
  });

  it('masks grid nodes that have values', () => {
    expect(ones(gridMask(grid, { kind: 'box', xmin: 5, ymin: 5, xmax: 35, ymax: 25 }))).toEqual([5, 6, 7, 9, 10]);
    expect(ones(gridMask(grid, { kind: 'polygon', ring: [[-1, -1], [25, -1], [-1, 25]] }))).toEqual([0, 1, 2, 4, 5, 8]);
    expect(ones(gridMask(grid, { kind: 'point', x: 14, y: 6 }))).toEqual([5]);
    expect(ones(gridMask(grid, { kind: 'point', x: 31, y: 19 }))).toEqual([]);
    expect(ones(gridMask(grid, { kind: 'box', xmin: 100, ymin: 0, xmax: 200, ymax: 10 }))).toEqual([]);
  });

  it('masks points held relative to an origin', () => {
    const positions = Float32Array.of(0, 0, 5, 10, 0, 6, 0, 10, 7);
    const origin: [number, number, number] = [1000, 2000, 0];
    expect(ones(pointsMask(positions, origin, { kind: 'box', xmin: 995, ymin: 1995, xmax: 1005, ymax: 2015 }))).toEqual([0, 2]);
    expect(ones(pointsMask(positions, origin, { kind: 'point', x: 1009, y: 2001 }))).toEqual([1]);
  });

  it('summarizes what a mask selects', () => {
    const m = gridMask(grid, { kind: 'box', xmin: 0, ymin: 10, xmax: 30, ymax: 20 });
    expect(maskedStats(grid.values, m)).toEqual({ count: 7, min: 4, max: 10, mean: 7 });
    expect(maskedStats(grid.values, new Uint8Array(12)).count).toBe(0);
  });
});
