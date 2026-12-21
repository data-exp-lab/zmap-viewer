/**
 * Grid file formats by name (a dataset's layout names one per surface). Each reader turns a
 * file's bytes into a {@link RegularGrid} in the file's own coordinates.
 *
 * GeoTIFF height fields are read in `@data-exp-lab/geo` (they need geotiff.js), which also takes a
 * grid in another CRS into the scene's.
 */
import { parseEsriAscii, parseSurfer } from './asciiGrids.ts';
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
  'esri-ascii': { label: 'ESRI ASCII grid', read: (bytes) => parseEsriAscii(new TextDecoder().decode(bytes)) },
  surfer: { label: 'Surfer grid', read: (bytes) => parseSurfer(bytes) },
};

export function gridReader(format: string | undefined): GridReader {
  const reader = GRID_READERS[format ?? DEFAULT_FORMAT];
  if (!reader) throw new Error(`unknown grid format ${JSON.stringify(format)}; known: ${Object.keys(GRID_READERS).join(', ')}`);
  return reader;
}

/** ZMAP files start with comments (!) and a header line starting with @. */
export function looksLikeZmap(text: string): boolean {
  for (const line of text.slice(0, 4000).split(/\r?\n/)) {
    const l = line.trim();
    if (l === '' || l.startsWith('!')) continue;
    return l.startsWith('@');
  }
  return false;
}

/**
 * A grid file's format from its first bytes (a few hundred are enough), whatever its name:
 * `geotiff`, `surfer`, `esri-ascii`, `zmap`, or null for anything else.
 */
export function sniffGridFormat(head: Uint8Array): string | null {
  const b = head;
  if (b.length >= 4 && ((b[0] === 0x49 && b[1] === 0x49 && (b[2] === 42 || b[2] === 43) && b[3] === 0) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && (b[3] === 42 || b[3] === 43)))) {
    return 'geotiff';
  }
  const text = new TextDecoder().decode(b.subarray(0, 4000));
  if (/^DS(AA|BB|RB)/.test(text)) return 'surfer';
  if (/^\s*(ncols|nrows)\s/i.test(text)) return 'esri-ascii';
  if (looksLikeZmap(text)) return 'zmap';
  return null;
}
