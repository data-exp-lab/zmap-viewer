/**
 * The domain of a dataset with no grid surfaces: what its camera frame, default view and flat plane
 * are built on. Scene x/y, elevations in feet.
 */
import type { Bounds, Vec3 } from '@data-exp-lab/core';
import type { LayerData } from '@data-exp-lab/layers';

/** A drilled hole from its collar to its total depth: the points it is straight between, elevations in feet. */
export type HoleReach = readonly Vec3[];

export interface DataExtent {
  /** False leaves the entry out. */
  frame?: boolean;
  bounds: Bounds | null;
}

/** Width given to a domain that is a single spot on the ground, in scene units. */
const LONE_SPAN = 1000;

const isBounds = (b: Bounds): boolean => b.every(Number.isFinite) && b[0] <= b[1] && b[2] <= b[3] && b[4] <= b[5];

/** The box around the data and holes, never flat in any direction; null if there is nothing to frame. */
export function dataDomain(data: readonly DataExtent[], holes: readonly HoleReach[]): Bounds | null {
  const d: Bounds = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
  const grow = (b: Bounds): void => {
    if (!isBounds(b)) return;
    for (const k of [0, 2, 4]) {
      d[k] = Math.min(d[k], b[k]);
      d[k + 1] = Math.max(d[k + 1], b[k + 1]);
    }
  };
  for (const { frame, bounds } of data) if (frame !== false && bounds) grow(bounds);
  for (const hole of holes) for (const [x, y, z] of hole) grow([x, x, y, y, z, z]);
  if (!isBounds(d)) return null;
  const widen = (k: number, span: number): void => {
    if (d[k + 1] > d[k]) return;
    d[k] -= span / 2;
    d[k + 1] += span / 2;
  };
  const across = Math.max(d[1] - d[0], d[3] - d[2]) / 10 || LONE_SPAN;
  widen(0, across);
  widen(2, across);
  widen(4, 1);
  return d;
}

const grow = (b: Bounds, x: number, y: number, z: number): void => {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
  b[0] = Math.min(b[0], x);
  b[1] = Math.max(b[1], x);
  b[2] = Math.min(b[2], y);
  b[3] = Math.max(b[3], y);
  b[4] = Math.min(b[4], z);
  b[5] = Math.max(b[5], z);
};

const fromPositions = (b: Bounds, positions: Float32Array, [ox, oy, oz]: readonly number[], z?: Float32Array): void => {
  for (let i = 0; i + 2 < positions.length; i += 3) grow(b, positions[i] + ox, positions[i + 1] + oy, z ? z[i / 3] : positions[i + 2] + oz);
};

/**
 * The box around a layer's data, as {@link DataExtent} bounds: scene x/y, elevations in feet. Lines
 * are taken in scene x/y and lie at 0. Null for data with no extent of its own here (holes, images).
 */
export function layerBounds(data: LayerData): Bounds | null {
  const b: Bounds = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
  switch (data.kind) {
    case 'surface': {
      const { nx, ny, xmin, ymin, dx, dy, values } = data.grid;
      let lo = Infinity;
      let hi = -Infinity;
      for (const v of values) {
        if (!Number.isFinite(v)) continue;
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
      grow(b, xmin, ymin, lo);
      grow(b, xmin + (nx - 1) * dx, ymin + (ny - 1) * dy, hi);
      break;
    }
    case 'points':
      fromPositions(b, data.points.positions, data.points.origin, data.points.elevations);
      break;
    case 'lines':
      if (data.coordinates !== 'scene') return null;
      for (const line of data.lines) for (const [x, y] of line) grow(b, x, y, 0);
      break;
    case 'mesh':
      for (const f of data.features) fromPositions(b, f.mesh.positions, f.mesh.origin);
      break;
    default:
      return null;
  }
  return isBounds(b) ? b : null;
}
