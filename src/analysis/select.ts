/** Selections applied to data: which grid nodes and which points they cover. */
import { gridExtent, type RegularGrid } from '@data-exp-lab/formats';
import type { Selection } from '../model/selection';

/** [xmin, xmax, ymin, ymax] of the selection. */
export function selectionBounds(s: Selection): [number, number, number, number] {
  if (s.kind === 'point') return [s.x, s.x, s.y, s.y];
  if (s.kind === 'box') return [s.xmin, s.xmax, s.ymin, s.ymax];
  let b: [number, number, number, number] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const [x, y] of s.ring) b = [Math.min(b[0], x), Math.max(b[1], x), Math.min(b[2], y), Math.max(b[3], y)];
  return b;
}

/** Whether (x, y) is inside a box or polygon (even-odd); a point selection contains no area. */
export function selectionContains(s: Selection, x: number, y: number): boolean {
  if (s.kind === 'point') return false;
  if (s.kind === 'box') return x >= s.xmin && x <= s.xmax && y >= s.ymin && y <= s.ymax;
  let inside = false;
  const r = s.ring;
  for (let a = 0, b = r.length - 1; a < r.length; b = a++) {
    const [xa, ya] = r[a];
    const [xb, yb] = r[b];
    if (ya > y !== yb > y && x < ((xb - xa) * (y - ya)) / (yb - ya) + xa) inside = !inside;
  }
  return inside;
}

/**
 * 1 for each node the selection covers that has a value, row-major like `grid.values`. A point
 * selects the node nearest it, if that is on the grid and not empty.
 */
export function gridMask(grid: RegularGrid, s: Selection): Uint8Array {
  const { nx, ny, xmin, ymin, dx, dy, values } = grid;
  const mask = new Uint8Array(nx * ny);
  if (s.kind === 'point') {
    const i = Math.round((s.x - xmin) / dx);
    const j = Math.round((s.y - ymin) / dy);
    if (i >= 0 && i < nx && j >= 0 && j < ny && Number.isFinite(values[j * nx + i])) mask[j * nx + i] = 1;
    return mask;
  }
  const [sx0, sx1, sy0, sy1] = selectionBounds(s);
  const [gx0, gx1, gy0, gy1] = gridExtent(grid);
  if (sx1 < gx0 || sx0 > gx1 || sy1 < gy0 || sy0 > gy1) return mask;
  // Only nodes inside the selection's bounds are tested.
  const i0 = Math.max(0, Math.ceil((sx0 - xmin) / dx));
  const i1 = Math.min(nx - 1, Math.floor((sx1 - xmin) / dx));
  const j0 = Math.max(0, Math.ceil((sy0 - ymin) / dy));
  const j1 = Math.min(ny - 1, Math.floor((sy1 - ymin) / dy));
  for (let j = j0; j <= j1; j++) {
    const y = ymin + j * dy;
    for (let i = i0; i <= i1; i++) {
      const k = j * nx + i;
      if (Number.isFinite(values[k]) && selectionContains(s, xmin + i * dx, y)) mask[k] = 1;
    }
  }
  return mask;
}

/**
 * 1 for each point (xyz triples relative to `origin`, as point layers hold them) the selection
 * covers. A point selection selects the nearest point.
 */
export function pointsMask(positions: Float32Array, origin: readonly [number, number, number], s: Selection): Uint8Array {
  const n = Math.floor(positions.length / 3);
  const mask = new Uint8Array(n);
  const [ox, oy] = origin;
  if (s.kind === 'point') {
    let best = -1;
    let bestD = Infinity;
    for (let k = 0; k < n; k++) {
      const d = (positions[3 * k] + ox - s.x) ** 2 + (positions[3 * k + 1] + oy - s.y) ** 2;
      if (d < bestD) [best, bestD] = [k, d];
    }
    if (best >= 0) mask[best] = 1;
    return mask;
  }
  const [x0, x1, y0, y1] = selectionBounds(s);
  for (let k = 0; k < n; k++) {
    const x = positions[3 * k] + ox;
    const y = positions[3 * k + 1] + oy;
    if (x >= x0 && x <= x1 && y >= y0 && y <= y1 && selectionContains(s, x, y)) mask[k] = 1;
  }
  return mask;
}

export interface MaskedStats {
  count: number;
  min: number;
  max: number;
  mean: number;
}

/** Count, range and mean of the finite values the mask selects; NaN range and mean when none. */
export function maskedStats(values: ArrayLike<number>, mask: Uint8Array): MaskedStats {
  let count = 0;
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (let k = 0; k < mask.length; k++) {
    const v = values[k];
    if (!mask[k] || !Number.isFinite(v)) continue;
    count++;
    sum += v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return count ? { count, min, max, mean: sum / count } : { count, min: NaN, max: NaN, mean: NaN };
}
