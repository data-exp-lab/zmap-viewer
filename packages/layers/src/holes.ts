import type { HoleValues } from '@data-exp-lab/formats';
import { MISSING_COLOR } from './categories.ts';
import { hexToRgb } from './color.ts';
import type { ColormapName } from './colormaps.ts';

/** What a hole shows: one property's values, colored by a colormap or by category. */
export type HoleColoring =
  | { kind: 'none' }
  | { kind: 'number'; values: HoleValues; samples: boolean; colormap: ColormapName; range: [number, number] }
  | { kind: 'category'; values: HoleValues; colors: ReadonlyMap<string, string> };

/** Geometry of one hole's values, as measured depths in feet along the hole, with what colors them. */
export interface HoleGeometry {
  /** Depths of the points: the ends of each interval or the samples, plus any bends between. */
  depths: Float64Array;
  /** Polyline cells: for intervals, one per interval; for samples, one in all. */
  cells: Uint32Array;
  /** Per point (samples) or per cell (intervals), when colored by number. */
  scalars?: Float32Array;
  /** Per cell, RGB, when colored by category. */
  rgb?: Uint8Array;
  perPoint: boolean;
}

/**
 * The geometry for a coloring; exported for tests. `bends` are the depths, in order, where the hole
 * changes direction: values get extra points there, so that they follow it.
 */
export function holeGeometry(coloring: HoleColoring, bends: readonly number[] = []): HoleGeometry | null {
  if (coloring.kind === 'none') return null;
  const { from, to } = coloring.values;
  const n = from.length;
  if (n === 0) return null;
  if (coloring.kind === 'number' && coloring.samples) {
    if (n < 2) return null;
    const numbers = coloring.values.numbers!;
    const depths = [from[0]];
    const scalars = [numbers[0]];
    let b = 0;
    for (let k = 1; k < n; k++) {
      while (b < bends.length && bends[b] <= from[k - 1]) b++;
      for (; b < bends.length && bends[b] < from[k]; b++) {
        const t = (bends[b] - from[k - 1]) / (from[k] - from[k - 1]);
        depths.push(bends[b]);
        scalars.push(numbers[k - 1] + t * (numbers[k] - numbers[k - 1]));
      }
      depths.push(from[k]);
      scalars.push(numbers[k]);
    }
    const cells = new Uint32Array(depths.length + 1);
    cells[0] = depths.length;
    for (let k = 0; k < depths.length; k++) cells[k + 1] = k;
    return { depths: Float64Array.from(depths), cells, scalars: Float32Array.from(scalars), perPoint: true };
  }
  const depths: number[] = [];
  // One cell per interval, however many points it takes, so that it keeps one color.
  const cells: number[] = [];
  for (let k = 0; k < n; k++) {
    const points = [from[k], ...bends.filter((d) => d > from[k] && d < to[k]), to[k]];
    cells.push(points.length, ...points.map((_, i) => depths.length + i));
    depths.push(...points);
  }
  const geometry = { depths: Float64Array.from(depths), cells: Uint32Array.from(cells), perPoint: false };
  if (coloring.kind === 'number') return { ...geometry, scalars: Float32Array.from(coloring.values.numbers!) };
  const rgb = new Uint8Array(3 * n);
  const missing = hexToRgb(MISSING_COLOR);
  coloring.values.categories!.forEach((c, k) => {
    const color = coloring.colors.get(c);
    const [r, g, b] = color ? hexToRgb(color) : missing;
    rgb.set([Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)], 3 * k);
  });
  return { ...geometry, rgb };
}
