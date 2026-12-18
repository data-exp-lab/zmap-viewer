import type { HoleValues } from '@data-exp-lab/formats';
import { MISSING_COLOR } from './categories.ts';
import { hexToRgb } from './color.ts';
import type { ColormapName } from './colormaps.ts';

/** What a hole shows: one property's values, colored by a colormap or by category. */
export type HoleColoring =
  | { kind: 'none' }
  | { kind: 'number'; values: HoleValues; samples: boolean; colormap: ColormapName; range: [number, number] }
  | { kind: 'category'; values: HoleValues; colors: ReadonlyMap<string, string> };

/** Geometry of one hole's values, in feet below the collar: segments as point pairs, with what colors them. */
export interface HoleGeometry {
  /** Depths of the points, two per segment for intervals, one per sample for samples. */
  depths: Float64Array;
  /** Line cells: for intervals, one per interval; for samples, one polyline. */
  cells: Uint32Array;
  /** Per point (samples) or per cell (intervals), when colored by number. */
  scalars?: Float32Array;
  /** Per cell, RGB, when colored by category. */
  rgb?: Uint8Array;
  perPoint: boolean;
}

/** The geometry for a coloring; exported for tests. */
export function holeGeometry(coloring: HoleColoring): HoleGeometry | null {
  if (coloring.kind === 'none') return null;
  const { from, to } = coloring.values;
  const n = from.length;
  if (n === 0) return null;
  if (coloring.kind === 'number' && coloring.samples) {
    if (n < 2) return null;
    const cells = new Uint32Array(n + 1);
    cells[0] = n;
    for (let k = 0; k < n; k++) cells[k + 1] = k;
    return { depths: Float64Array.from(from), cells, scalars: Float32Array.from(coloring.values.numbers!), perPoint: true };
  }
  const depths = new Float64Array(2 * n);
  const cells = new Uint32Array(3 * n);
  for (let k = 0; k < n; k++) {
    depths[2 * k] = from[k];
    depths[2 * k + 1] = to[k];
    cells.set([2, 2 * k, 2 * k + 1], 3 * k);
  }
  if (coloring.kind === 'number') return { depths, cells, scalars: Float32Array.from(coloring.values.numbers!), perPoint: false };
  const rgb = new Uint8Array(3 * n);
  const missing = hexToRgb(MISSING_COLOR);
  coloring.values.categories!.forEach((c, k) => {
    const color = coloring.colors.get(c);
    const [r, g, b] = color ? hexToRgb(color) : missing;
    rgb.set([Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)], 3 * k);
  });
  return { depths, cells, rgb, perPoint: false };
}
