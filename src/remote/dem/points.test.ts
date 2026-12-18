import { describe, expect, it } from 'vitest';
import { SYNTHETIC_PRJ } from '../../../scripts/lib/synthetic';
import { createSceneTransform, type SceneTransform } from '@data-exp-lab/geo';
import type { Vec3 } from '@data-exp-lab/core';
import type { DemGrid } from './fetch';
import { demGridToPoints } from './points';

const grid: DemGrid = {
  width: 3,
  height: 2,
  x0: -9_830_000,
  y0: 4_770_000,
  dx: 0.3048,
  dy: 0.5,
  values: new Float32Array([500, NaN, 502, NaN, 504, 505]),
};
/** Column and row of the finite pixels. */
const valid = [
  [0, 0],
  [2, 0],
  [1, 1],
  [2, 1],
];

const identity: Pick<SceneTransform, 'toSceneBatch'> = { toSceneBatch: () => {} };

describe('demGridToPoints', () => {
  it('makes one point per finite pixel center', () => {
    const { positions, elevations, origin } = demGridToPoints(grid, identity, [-9_830_000, 4_770_000, 100]);
    expect(Array.from(elevations)).toEqual([500, 502, 504, 505]);
    expect(origin).toEqual([-9_830_000, 4_770_000, 100]);
    expect(positions).toBeInstanceOf(Float32Array);
    expect(positions).toHaveLength(12);
    valid.forEach(([i, j], k) => {
      // Float32 alone has a spacing of 1 m at these coordinates.
      expect(positions[3 * k]).toBeCloseTo((i + 0.5) * grid.dx, 6);
      expect(positions[3 * k + 1]).toBeCloseTo(-(j + 0.5) * grid.dy, 6);
      expect(positions[3 * k + 2]).toBe(elevations[k] - 100);
    });
  });

  it('puts points where the scene transform does', async () => {
    const transform = await createSceneTransform(SYNTHETIC_PRJ);
    const [ox, oy] = transform.toScene(grid.x0, grid.y0);
    const origin: Vec3 = [Math.round(ox), Math.round(oy), 0];
    const { positions } = demGridToPoints(grid, transform, origin);
    valid.forEach(([i, j], k) => {
      const [x, y] = transform.toScene(grid.x0 + (i + 0.5) * grid.dx, grid.y0 - (j + 0.5) * grid.dy);
      expect(positions[3 * k]).toBeCloseTo(x - origin[0], 5);
      expect(positions[3 * k + 1]).toBeCloseTo(y - origin[1], 5);
    });
  });

  it('drops points that cannot be transformed', () => {
    const failSecond: Pick<SceneTransform, 'toSceneBatch'> = {
      toSceneBatch: (xs) => {
        xs[1] = NaN;
      },
    };
    const { positions, elevations } = demGridToPoints(grid, failSecond, [0, 0, 0]);
    expect(Array.from(elevations)).toEqual([500, 504, 505]);
    expect(positions).toHaveLength(9);
    expect(positions[5]).toBe(504);
  });

  it('returns no points for an empty grid', () => {
    const empty = { ...grid, values: new Float32Array(6).fill(NaN) };
    const { positions, elevations } = demGridToPoints(empty, identity, [0, 0, 0]);
    expect(positions).toHaveLength(0);
    expect(elevations).toHaveLength(0);
  });
});
