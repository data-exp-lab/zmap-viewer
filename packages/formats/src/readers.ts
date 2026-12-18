/**
 * Grid file formats by name (a dataset's layout names one per surface). Each reader turns a
 * file's bytes into a {@link RegularGrid} in the file's own coordinates.
 *
 * Only ZMAP is registered. A GeoTIFF height field would be the next reader; one in another CRS
 * than the scene's would need a transform passed in its context.
 */
import type { RegularGrid } from './grid.ts';
import { parseZmap } from './zmap.ts';

export interface GridReader {
  /** Name shown in errors. */
  label: string;
  read(bytes: ArrayBuffer, context: { name: string }): Promise<RegularGrid> | RegularGrid;
}

export const DEFAULT_FORMAT = 'zmap';

export const GRID_READERS: Readonly<Record<string, GridReader>> = {
  zmap: { label: 'ZMAP', read: (bytes) => parseZmap(new TextDecoder().decode(bytes)) },
};

export function gridReader(format: string | undefined): GridReader {
  const reader = GRID_READERS[format ?? DEFAULT_FORMAT];
  if (!reader) throw new Error(`unknown grid format ${JSON.stringify(format)}; known: ${Object.keys(GRID_READERS).join(', ')}`);
  return reader;
}
