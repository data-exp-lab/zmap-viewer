/**
 * Grid file formats a dataset's surfaces can be in, chosen by a surface's `format` in layout.json.
 * Each reader turns a file's bytes into a {@link RegularGrid} in the scene's CRS.
 *
 * Only ZMAP is registered. A GeoTIFF height field is the next reader: its pixels and geotransform
 * become a GeoRaster (src/geo/raster.ts), and `rasterToGrid` gives the grid when the raster is
 * north-up in the scene's CRS. A raster in another CRS needs the scene transform, which a reader
 * would then take in its context (see docs/data-types.md).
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
