import { describe, expect, it } from 'vitest';
import type { RegularGrid } from '../data/grid';
import type { CameraState } from '../model/camera';
import { intersectGrid, viewRay } from './pick';

// A 21 x 21 grid over 0..200 with z = 100 + 0.5 x, and a hole around (150, 150).
const grid: RegularGrid = {
  nx: 21,
  ny: 21,
  xmin: 0,
  ymin: 0,
  dx: 10,
  dy: 10,
  values: Float32Array.from({ length: 441 }, (_, k) => {
    const i = k % 21;
    const j = Math.floor(k / 21);
    return i === 15 && j === 15 ? NaN : 100 + 5 * i;
  }),
};

const camera = (c: Partial<CameraState>): CameraState => ({
  position: [0, 0, 10],
  focalPoint: [0, 0, 0],
  viewUp: [0, 1, 0],
  viewAngle: 90,
  parallel: false,
  parallelScale: 1,
  ...c,
});

describe('picking', () => {
  it('casts rays through pixels, undoing vertical exaggeration', () => {
    expect(viewRay(camera({}), 200, 100, 100, 50, 1)).toEqual({ origin: [0, 0, 10], dir: [0, 0, -1] });
    const corner = viewRay(camera({}), 200, 100, 200, 0, 1);
    expect(corner.dir[0]).toBeCloseTo(2);
    expect(corner.dir[1]).toBeCloseTo(1);
    const exaggerated = viewRay(camera({}), 200, 100, 100, 50, 5);
    expect(exaggerated).toEqual({ origin: [0, 0, 2], dir: [0, 0, -0.2] });
    const parallel = viewRay(camera({ parallel: true, parallelScale: 3 }), 200, 100, 200, 100, 1);
    expect(parallel.origin.map((v) => Math.round(v * 1e9) / 1e9)).toEqual([6, -3, 10]);
    expect(parallel.dir).toEqual([0, 0, -1]);
  });

  it('finds where an oblique ray meets the surface as drawn', () => {
    // From high over the west edge, heading east and down.
    const hit = intersectGrid(grid, { origin: [0, 55, 400], dir: [1, 0, -1] });
    // 400 - t = 100 + 0.5 t  =>  t = 200
    expect(hit?.t).toBeCloseTo(200);
    expect(hit).toMatchObject({ i: 20, j: 6 });
    expect(hit?.z).toBeCloseTo(200);
  });

  it('looks straight down, and misses holes, the outside and rays going away', () => {
    expect(intersectGrid(grid, { origin: [42, 42, 1000], dir: [0, 0, -1] })?.z).toBeCloseTo(121);
    expect(intersectGrid(grid, { origin: [150, 150, 1000], dir: [0, 0, -1] })).toBeNull();
    expect(intersectGrid(grid, { origin: [500, 50, 1000], dir: [0, 0, -1] })).toBeNull();
    expect(intersectGrid(grid, { origin: [0, 55, 400], dir: [1, 0, 1] })).toBeNull();
  });
});
