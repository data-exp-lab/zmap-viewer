/**
 * Colors for categorical values (lithologies, formations, statuses), shared by the 3D view and
 * the charts so a category looks the same everywhere. Categories are given colors in sorted order,
 * so a category keeps its color however the holes that hold it are ordered or filtered.
 */

/** Tableau 10, then its lighter companions: 20 colors, distinct enough side by side. */
export const CATEGORY_PALETTE = [
  '#4e79a7', '#f28e2b', '#e15759', '#76b7b2', '#59a14f', '#edc948', '#b07aa1', '#ff9da7', '#9c755f', '#bab0ac',
  '#a0cbe8', '#ffbe7d', '#ff9d9a', '#86bcb6', '#8cd17d', '#f1ce63', '#d4a6c8', '#fabfd2', '#d7b5a6', '#79706e',
] as const;

/** The color of missing values. */
export const MISSING_COLOR = '#808080';

/** Each distinct non-empty category, sorted, with its color; past the palette's end colors repeat. */
export function categoryColors(categories: Iterable<string>): Map<string, string> {
  const sorted = [...new Set(categories)].filter((c) => c !== '').sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return new Map(sorted.map((c, k) => [c, CATEGORY_PALETTE[k % CATEGORY_PALETTE.length]]));
}
