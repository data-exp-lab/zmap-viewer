import type { Bounds, Vec3 } from '@data-exp-lab/core';
import type { Column } from '@data-exp-lab/tables';

export interface PointCloudData {
  /** xyz triples with `origin` already subtracted. */
  positions: Float32Array;
  origin: Vec3;
  /** z of each point in feet, unscaled. */
  elevations: Float32Array;
  /** Values measured at each point (one row per point, in order), which it can be colored by. */
  channels?: readonly Column[];
}

/** Linearly interpolated percentiles of the finite values, in the order asked, or null if there are none. */
export function percentiles(values: Float32Array, ps: readonly number[]): number[] | null {
  const sorted = values.filter((v) => Number.isFinite(v)).sort();
  if (sorted.length === 0) return null;
  return ps.map((p) => {
    const pos = (p / 100) * (sorted.length - 1);
    const i = Math.floor(pos);
    const next = Math.min(i + 1, sorted.length - 1);
    return sorted[i] + (pos - i) * (sorted[next] - sorted[i]);
  });
}

/** Linearly interpolated percentiles of the finite values, or null if there are none. */
export function percentileRange(
  values: Float32Array,
  low = 2,
  high = 98,
): [number, number] | null {
  const r = percentiles(values, [low, high]);
  return r && [r[0], r[1]];
}

/** Percentile of the elevations taken as the top of a point cloud, so stray spikes are left out. */
export const TOP_PERCENTILE = 99.9;

/** Bounds of the finite points; inverted infinities when there are none. */
export function pointBounds(positions: Float32Array): Bounds {
  const b: Bounds = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
  for (let k = 0; k + 2 < positions.length; k += 3) {
    const x = positions[k];
    const y = positions[k + 1];
    const z = positions[k + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    if (x < b[0]) b[0] = x;
    if (x > b[1]) b[1] = x;
    if (y < b[2]) b[2] = y;
    if (y > b[3]) b[3] = y;
    if (z < b[4]) b[4] = z;
    if (z > b[5]) b[5] = z;
  }
  return b;
}

/** One single-point vertex cell per point, in vtk's [size, id, ...] layout. */
export function vertexCells(count: number): Uint32Array {
  const cells = new Uint32Array(2 * count);
  for (let i = 0; i < count; i++) {
    cells[2 * i] = 1;
    cells[2 * i + 1] = i;
  }
  return cells;
}
