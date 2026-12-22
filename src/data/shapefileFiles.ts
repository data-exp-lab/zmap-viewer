/** What data types that read shapefiles share: the files of one shapefile, its CRS and attributes. */
import { parseDbf, type DbfTable, type ShpHeader } from '@data-exp-lab/formats';
import { sameCoordinates } from '@data-exp-lab/geo';
import { MAX_CATEGORIES, type Column } from '@data-exp-lab/tables';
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

export async function readResponse(file: string, ctx: DataReadContext, init?: Parameters<DataReadContext['read']>[1]): Promise<Response> {
  const response = await ctx.read(file, init);
  if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
  return response;
}

export async function readDbf(dbf: string, cpg: string | undefined, ctx: DataReadContext): Promise<DbfTable> {
  const encoding = cpg === undefined ? undefined : await (await readResponse(cpg, ctx)).text();
  return parseDbf(new Uint8Array(await (await readResponse(dbf, ctx)).arrayBuffer()), { cpg: encoding });
}

/** dBASE numbers as number columns, everything else (text, dates, logical) as categories. */
export function attributeColumns({ fields, values }: DbfTable): Column[] {
  const seen = new Map<string, number>();
  return fields.map((field, i): Column => {
    const base = field.name || `column_${i + 1}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    const name = n === 0 ? base : `${base}_${n + 1}`;
    if (field.type === 'N' || field.type === 'F') {
      return {
        name,
        type: 'number',
        values: Float64Array.from(values, (row) => {
          const v = row[i];
          return typeof v === 'number' ? v : NaN;
        }),
      };
    }
    const index = new Map<string, number>();
    const codes = Int32Array.from(values, (row) => {
      const v = row[i];
      if (v === null) return -1;
      const s = String(v);
      let code = index.get(s);
      if (code === undefined) {
        if (index.size >= MAX_CATEGORIES) throw new Error(`column ${name}: more than ${MAX_CATEGORIES} distinct values`);
        index.set(s, (code = index.size));
      }
      return code;
    });
    return { name, type: 'category', codes, categories: [...index.keys()] };
  });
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
