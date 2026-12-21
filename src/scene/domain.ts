/**
 * The domain of a dataset with no grid surfaces: what its camera frame, default view and flat plane
 * are built on. Scene x/y, elevations in feet.
 */
import type { Bounds } from '@data-exp-lab/core';

/** A drilled hole from its collar down to its total depth. */
export interface HoleReach {
  x: number;
  y: number;
  /** Elevation of the collar, feet. */
  collar: number;
  depth: number;
}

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
  for (const { x, y, collar, depth } of holes) grow([x, x, y, y, collar - depth, collar]);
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
