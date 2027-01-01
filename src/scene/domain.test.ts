import { describe, expect, it } from 'vitest';
import type { Bounds } from '@data-exp-lab/core';
import { dataDomain, type HoleReach, layerBounds } from './domain';

const points: Bounds = [0, 1000, 0, 2000, -500, -100];
const holes: HoleReach[] = [
  [
    [1500, 100, 600],
    [1500, 100, -1400],
  ],
  [
    [-200, 300, 550],
    [-200, 300, 450],
  ],
];

describe('dataDomain', () => {
  it('frames points alone, over every entry', () => {
    expect(dataDomain([{ bounds: points }], [])).toEqual(points);
    expect(dataDomain([{ bounds: points }, { bounds: [-10, 10, 0, 10, 0, 50] }], [])).toEqual([-10, 1000, 0, 2000, -500, 50]);
  });

  it('frames holes alone, from their collars down to total depth', () => {
    expect(dataDomain([], holes)).toEqual([-200, 1500, 100, 300, -1400, 600]);
  });

  it('frames points and holes together', () => {
    expect(dataDomain([{ bounds: points }], holes)).toEqual([-200, 1500, 0, 2000, -1400, 600]);
  });

  it('frames the whole path of an angled hole, not just its collar', () => {
    const angled: HoleReach = [
      [0, 0, 600],
      [700, 0, -100],
      [700, 900, -200],
    ];
    expect(dataDomain([], [angled])).toEqual([0, 700, 0, 900, -200, 600]);
  });

  it('leaves out entries with frame false', () => {
    const deep: Bounds = [-9000, 9000, -9000, 9000, -90000, -80000];
    expect(dataDomain([{ bounds: points }, { frame: false, bounds: deep }], [])).toEqual(points);
    expect(dataDomain([{ frame: false, bounds: deep }], [])).toBeNull();
  });

  it('is null with no data, and skips bounds that are not numbers', () => {
    expect(dataDomain([], [])).toBeNull();
    expect(dataDomain([{ bounds: null }, { bounds: [NaN, 1, 0, 1, 0, 1] }], [[[NaN, 0, 0]]])).toBeNull();
  });

  it('gives a lone point or a line of data some size', () => {
    expect(dataDomain([{ bounds: [5, 5, 7, 7, -3, -3] }], [])).toEqual([-495, 505, -493, 507, -3.5, -2.5]);
    expect(dataDomain([{ bounds: [0, 0, 0, 200, 0, 10] }], [])).toEqual([-10, 10, 0, 200, 0, 10]);
  });
});

describe('layerBounds', () => {
  it('spans a grid from its first node to its last, over its non-empty values', () => {
    const grid = { nx: 3, ny: 2, xmin: 10, ymin: 20, dx: 5, dy: 10, values: Float32Array.of(NaN, 4, -2, 7, 1, NaN) };
    expect(layerBounds({ kind: 'surface', grid })).toEqual([10, 20, 20, 30, -2, 7]);
    expect(layerBounds({ kind: 'surface', grid: { ...grid, values: Float32Array.of(NaN, NaN, NaN, NaN, NaN, NaN) } })).toBeNull();
  });

  it('adds back the origin of points and meshes, and takes points at their elevations', () => {
    const points = { positions: Float32Array.of(-1, -2, 0, 3, 4, 0), origin: [100, 200, 0] as [number, number, number], elevations: Float32Array.of(-50, 60) };
    expect(layerBounds({ kind: 'points', points })).toEqual([99, 103, 198, 204, -50, 60]);
    const mesh = { origin: [10, 10, -5] as [number, number, number], positions: Float32Array.of(0, 0, 0, 2, 0, 1, 0, 3, 4), indices: Uint32Array.of(0, 1, 2) };
    expect(layerBounds({ kind: 'mesh', features: [{ row: 0, mesh }], table: null })).toEqual([10, 12, 10, 13, -5, -1]);
  });

  it('takes lines in scene x/y at 0, and gives nothing for lines in lon/lat', () => {
    const lines = [[[1, 2], [3, -4]]] as [number, number][][];
    expect(layerBounds({ kind: 'lines', lines, coordinates: 'scene' })).toEqual([1, 3, -4, 2, 0, 0]);
    expect(layerBounds({ kind: 'lines', lines, coordinates: 'lonlat' })).toBeNull();
  });
});
