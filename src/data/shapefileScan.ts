/**
 * Finds the shapefiles of a folder opened without a layout, from the file names and each `.shp`'s
 * 100-byte header. Node runs this too (through the Vite config), so it imports nothing that needs a
 * browser build.
 */
import { readShpHeader } from '@data-exp-lab/formats';
import type { SkippedFile } from './autoLayout.ts';

export const SHAPEFILE_POINTS = 'shapefile-points';
export const SHAPEFILE_MESH = 'shapefile-mesh';
/** The largest multipatch `.shp` that is read whole. */
export const MAX_SHP_BYTES = 200 * 1024 * 1024;
/** The `simplify` option given to a larger multipatch file that no layout describes. */
export const DEFAULT_SIMPLIFY_FEET = 50;

const HEADER_BYTES = 100;
const POINT_TYPES = new Set([1, 11, 21]);
const MULTIPATCH = 31;
const SIDECARS = ['dbf', 'shx', 'prj', 'cpg'] as const;

export interface FoundShapefile {
  /** The `.shp` file's name. */
  name: string;
  type: typeof SHAPEFILE_POINTS | typeof SHAPEFILE_MESH;
  /** The `.shp` and the files beside it. */
  files: string[];
  prj?: string;
  /** A multipatch `.shp` too large to be read whole. */
  oversized?: { bytes: number };
}

export interface ScanOptions {
  /** Whether multipatch files over {@link MAX_SHP_BYTES} are listed, to be read feature by feature, rather than skipped. */
  largeMeshes?: boolean;
}

export const megabytes = (bytes: number): number => Math.ceil(bytes / 1024 / 1024);

export function sizeError(file: string, bytes: number): string {
  return (
    `${file} is ${megabytes(bytes)} MB; a .shp over ${megabytes(MAX_SHP_BYTES)} MB is not read whole. The option "simplify" ` +
    '(the largest error allowed, in feet; 50 is a sensible value) reads it feature by feature, with its .shx'
  );
}

/**
 * The shapefiles among `names` that the viewer reads, by name. `readRange` gives up to `length`
 * bytes of a file from `start`; a `.shp` can be very large, so only its header is asked for.
 */
export async function scanShapefiles(
  names: readonly string[],
  readRange: (name: string, start: number, length: number) => Promise<Uint8Array>,
  { largeMeshes = false }: ScanOptions = {},
): Promise<{ shapefiles: FoundShapefile[]; skipped: SkippedFile[] }> {
  const sorted = [...names].sort();
  const shapefiles: FoundShapefile[] = [];
  const skipped: SkippedFile[] = [];
  for (const name of sorted) {
    if (name.startsWith('.') || !/\.shp$/i.test(name)) continue;
    const base = name.slice(0, -4);
    try {
      const header = await readRange(name, 0, HEADER_BYTES);
      const { shapeType } = readShpHeader(header);
      if (!POINT_TYPES.has(shapeType) && shapeType !== MULTIPATCH) {
        throw new Error(`shape type ${shapeType} is not read: only points and multipatch surfaces are`);
      }
      const bytes = new DataView(header.buffer, header.byteOffset).getInt32(24) * 2;
      const oversized = shapeType === MULTIPATCH && bytes > MAX_SHP_BYTES;
      if (oversized && !largeMeshes) throw new Error(sizeError(name, bytes));
      const beside = SIDECARS.flatMap((ext) => sorted.find((n) => n.slice(0, -4) === base && n.slice(-4).toLowerCase() === `.${ext}`) ?? []);
      if (oversized && !beside.some((n) => /\.shx$/i.test(n))) {
        throw new Error(`${name} is ${megabytes(bytes)} MB, which is read feature by feature with its .shx, and there is no .shx beside it`);
      }
      const prj = beside.find((n) => /\.prj$/i.test(n));
      shapefiles.push({
        name,
        type: shapeType === MULTIPATCH ? SHAPEFILE_MESH : SHAPEFILE_POINTS,
        files: [name, ...beside],
        ...(prj ? { prj } : {}),
        ...(oversized ? { oversized: { bytes } } : {}),
      });
    } catch (err) {
      skipped.push({ name, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { shapefiles, skipped };
}
