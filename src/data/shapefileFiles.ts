/** What data types that read shapefiles share: the files of one shapefile, and its CRS. */
import type { ShpHeader } from '@data-exp-lab/formats';
import { sameCoordinates } from '@data-exp-lab/geo';
import { crsLabel } from '../geo/sceneCrs.ts';
import type { DataReadContext } from './dataTypes.ts';

export interface ShapefileFiles {
  shp: string;
  dbf?: string;
  prj?: string;
  cpg?: string;
  shx?: string;
}

const PART = /^(.*)\.(shp|dbf|prj|cpg|shx)$/i;

/** Sorts the files of one shapefile, given in any order. */
export function shapefileFiles(files: readonly string[]): ShapefileFiles {
  const parts: Partial<ShapefileFiles> = {};
  let base: string | undefined;
  for (const file of files) {
    const m = PART.exec(file);
    if (!m) throw new Error(`${file}: not a .shp, .dbf, .prj, .cpg or .shx file`);
    const ext = m[2].toLowerCase() as keyof ShapefileFiles;
    if (base !== undefined && m[1] !== base) throw new Error(`the files of a shapefile share one base name: ${files.join(', ')}`);
    if (parts[ext] !== undefined) throw new Error(`more than one .${ext} file`);
    base = m[1];
    parts[ext] = file;
  }
  if (parts.shp === undefined) throw new Error('no .shp file listed');
  return parts as ShapefileFiles;
}

export async function readResponse(file: string, ctx: DataReadContext): Promise<Response> {
  const response = await ctx.read(file);
  if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
  return response;
}

/** In the CRS's unit; above the noise between two writings of one CRS. */
const TOLERANCE = 0.01;

/** Throws unless the shapefile's `.prj` is the scene's CRS; with no `.prj` it is taken to be. */
export async function checkShapefileCrs(prj: string | undefined, { box }: ShpHeader, ctx: DataReadContext): Promise<void> {
  if (prj === undefined) return;
  const [crs, scene] = await Promise.all([readResponse(prj, ctx).then((r) => r.text()), ctx.sceneCrs()]);
  const corners = [box.min[0], box.max[0], box.min[1], box.max[1]].map((v) => (Number.isFinite(v) ? v : 0)) as [number, number, number, number];
  if (sameCoordinates(crs, scene, corners, TOLERANCE)) return;
  throw new Error(`the shapefile is in ${crsLabel(crs)} and the scene in ${crsLabel(scene)}; shapefiles in another CRS than the scene's are not reprojected yet`);
}
