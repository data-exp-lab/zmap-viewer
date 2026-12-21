/**
 * The `shapefile-mesh` data type: an ESRI multipatch shapefile as published, as a mesh layer of its
 * features (all, or those the `where` option names), with their dBASE attributes. x/y are in the
 * scene CRS and z in feet or metres. Entries that list the same files share one read of them.
 */
import type { Bounds } from '@data-exp-lab/core';
import { readMultiPatch, readShpHeader, type ShpHeader, type TriangleMesh } from '@data-exp-lab/formats';
import { meshBounds, triangleCount, type MeshFeature } from '@data-exp-lab/layers';
import { cellValue, type Column, type ColumnTable } from '@data-exp-lab/tables';
import { selectionContains } from '../analysis/select.ts';
import type { MeshSettings } from '../model/document.ts';
import type { DataReadContext, DataType, OpenedData } from './dataTypes.ts';
import { PALETTE } from './palette.ts';
import { attributeColumns, checkShapefileCrs, readDbf, readResponse, shapefileFiles, type ShapefileFiles } from './shapefileFiles.ts';

export const SHAPEFILE_MESH = 'shapefile-mesh';
export const MAX_SHP_BYTES = 200 * 1024 * 1024;
const OPTION_KEYS = new Set(['unit', 'where', 'color', 'colorBy']);
const MULTIPATCH = 31;
const HEADER_BYTES = 100;
const METERS_TO_FEET = 1 / 0.3048;
const HEX = /^#[0-9a-fA-F]{6}$/;

type Value = string | number;

export interface ShapefileMeshOptions {
  /** Of z; feet by default. */
  unit?: 'ft' | 'm';
  /** By column name, the values a feature must have one of to be in the layer. */
  where?: Record<string, Value | Value[]>;
  /** `#rrggbb`: the layer's starting color. */
  color?: string;
  /** A column the layer is colored by at the start. */
  colorBy?: string;
}

const isColor = (v: unknown): v is string => typeof v === 'string' && HEX.test(v);
const isColumnName = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= 500;
const isValue = (v: unknown): v is Value => typeof v === 'string' || Number.isFinite(v);

/** Checks options from a layout (untrusted). */
export function checkShapefileMeshOptions(raw: Readonly<Record<string, unknown>>): ShapefileMeshOptions {
  for (const key of Object.keys(raw)) if (!OPTION_KEYS.has(key)) throw new Error(`unknown option ${JSON.stringify(key)}`);
  const { unit, where, color, colorBy } = raw;
  if (unit !== undefined && unit !== 'ft' && unit !== 'm') throw new Error('option unit must be "ft" or "m"');
  if (where !== undefined) {
    if (typeof where !== 'object' || where === null || Array.isArray(where)) throw new Error('option where must be an object of column names');
    for (const [name, v] of Object.entries(where)) {
      if (!(Array.isArray(v) ? v.length > 0 && v.every(isValue) : isValue(v))) {
        throw new Error(`option where: column ${JSON.stringify(name)} needs a text or number, or a list of them`);
      }
    }
  }
  if (color !== undefined && !isColor(color)) throw new Error('option color must be #rrggbb');
  if (colorBy !== undefined && !isColumnName(colorBy)) throw new Error('option colorBy must be a column name');
  return raw as ShapefileMeshOptions;
}

/** What one multipatch shapefile holds, shared by the layers made from it. */
export interface MultiPatchShapefile {
  /** One per record of the `.shp`. */
  meshes: TriangleMesh[];
  skippedRings: number;
  /** The 1-based record of each row of `attributes`. */
  recordNumbers: ArrayLike<number>;
  /** Null with no `.dbf`. */
  attributes: Column[] | null;
}

export interface ShapefileMesh {
  features: MeshFeature[];
  /** The attributes of the layer's features, including any with no triangles. */
  table: ColumnTable;
  /** The table row of each feature. */
  rowOf: Int32Array;
  warnings: string[];
}

const noDbf = (file: MultiPatchShapefile): string => (file.attributes ? '' : ': no .dbf file is listed');

/** The rows that `where` keeps. */
function matching(file: MultiPatchShapefile, where: NonNullable<ShapefileMeshOptions['where']>): number[] {
  const conditions = Object.entries(where).map(([name, wanted]) => {
    const column = file.attributes?.find((c) => c.name === name);
    if (!column) throw new Error(`option where: no column ${JSON.stringify(name)}${noDbf(file)}`);
    const values = new Set<Value | null>(Array.isArray(wanted) ? wanted : [wanted]);
    return { name, keeps: (row: number) => values.has(cellValue(column, row)) };
  });
  const all = Array.from({ length: file.recordNumbers.length }, (_, r) => r);
  const rows = all.filter((r) => conditions.every((c) => c.keeps(r)));
  if (conditions.length > 0 && rows.length === 0) {
    const alone = conditions.filter((c) => !all.some(c.keeps));
    const names = (alone.length ? alone : conditions).map((c) => JSON.stringify(c.name)).join(', ');
    throw new Error(`option where: no feature matches on column ${names}`);
  }
  return rows;
}

/** A column's values at `rows`, with only the categories found there. */
function takeRows(column: Column, rows: readonly number[]): Column {
  if (column.type === 'number') return { name: column.name, type: 'number', values: Float64Array.from(rows, (r) => column.values[r]) };
  const categories: string[] = [];
  const recoded = new Map<number, number>();
  const codes = Int32Array.from(rows, (r) => {
    const old = column.codes[r];
    if (old < 0) return -1;
    let code = recoded.get(old);
    if (code === undefined) {
      recoded.set(old, (code = categories.length));
      categories.push(column.categories[old]);
    }
    return code;
  });
  return { name: column.name, type: 'category', codes, categories };
}

/** A mesh with its elevations converted from metres; `indices` are shared. */
function fromMeters({ origin, positions, indices }: TriangleMesh): TriangleMesh {
  return {
    origin: [origin[0], origin[1], origin[2] * METERS_TO_FEET],
    positions: positions.map((v, i) => (i % 3 === 2 ? v * METERS_TO_FEET : v)),
    indices,
  };
}

/** Applies the options to what was read. */
export function shapefileMesh(file: MultiPatchShapefile, options: ShapefileMeshOptions): ShapefileMesh {
  const rows = matching(file, options.where ?? {});
  if (options.colorBy !== undefined && !file.attributes?.some((c) => c.name === options.colorBy)) {
    throw new Error(`option colorBy: no column ${JSON.stringify(options.colorBy)}${noDbf(file)}`);
  }
  const features: MeshFeature[] = [];
  let empty = 0;
  rows.forEach((source, row) => {
    const mesh = file.meshes[file.recordNumbers[source] - 1];
    if (triangleCount(mesh) === 0) empty++;
    else features.push({ row, mesh: options.unit === 'm' ? fromMeters(mesh) : mesh });
  });
  const warnings: string[] = [];
  if (empty) warnings.push(`${empty} of ${rows.length} features have no triangles and are not drawn`);
  if (file.skippedRings) warnings.push(`${file.skippedRings} ring parts in the file are skipped: only triangle strips, fans and lists are drawn`);
  return {
    features,
    table: { rows: rows.length, columns: (file.attributes ?? []).map((c) => takeRows(c, rows)) },
    rowOf: Int32Array.from(features, (f) => f.row),
    warnings,
  };
}

function checkSize(file: string, bytes: number | null): void {
  if (bytes === null || !(bytes > MAX_SHP_BYTES)) return;
  const mb = (n: number) => Math.ceil(n / 1024 / 1024);
  throw new Error(`${file} is ${mb(bytes)} MB; a .shp over ${mb(MAX_SHP_BYTES)} MB is not read yet`);
}

/** The whole file's size as the response headers give it, or null. */
function totalSize(response: Response): number | null {
  if (response.status === 206) {
    const total = /\/(\d+)\s*$/.exec(response.headers.get('content-range') ?? '');
    return total ? Number(total[1]) : null;
  }
  const length = response.headers.get('content-length');
  return length === null ? null : Number(length);
}

/**
 * A `.shp`, or only its header. One over the size limit is refused from the response headers, or
 * else from the length its header declares, without downloading the rest.
 */
async function readShp(file: string, ctx: DataReadContext, headerOnly: boolean): Promise<Uint8Array> {
  const response = await readResponse(file, ctx, headerOnly ? { headers: { Range: `bytes=0-${HEADER_BYTES - 1}` } } : undefined);
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array(0);
  let out = new Uint8Array(HEADER_BYTES);
  let length = 0;
  /** Whether `out` has its final size. */
  let sized = headerOnly;
  const declared = () => new DataView(out.buffer).getInt32(24) * 2;
  try {
    checkSize(file, totalSize(response));
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      let at = 0;
      while (at < value.length) {
        if (length === out.length) {
          if (sized) break;
          sized = true;
          const size = declared();
          checkSize(file, size);
          if (size <= length) break;
          const grown = new Uint8Array(size);
          grown.set(out);
          out = grown;
        }
        const n = Math.min(value.length - at, out.length - length);
        out.set(value.subarray(at, at + n), length);
        length += n;
        at += n;
      }
      if (sized && length === out.length) break;
    }
    if (length >= HEADER_BYTES) checkSize(file, declared());
  } finally {
    void reader.cancel().catch(() => {});
  }
  return out.subarray(0, length);
}

async function readFile(parts: ShapefileFiles, ctx: DataReadContext): Promise<MultiPatchShapefile> {
  const shp = await readShp(parts.shp, ctx, false);
  await checkShapefileCrs(parts.prj, readShpHeader(shp), ctx);
  const { meshes, skippedRings } = readMultiPatch(shp);
  if (parts.dbf === undefined) return { meshes, skippedRings, recordNumbers: Uint32Array.from(meshes, (_, i) => i + 1), attributes: null };
  const dbf = await readDbf(parts.dbf, parts.cpg, ctx);
  if (dbf.records !== meshes.length) throw new Error(`${parts.dbf} has ${dbf.records} records and ${parts.shp} ${meshes.length} shapes`);
  return { meshes, skippedRings, recordNumbers: dbf.recordNumbers, attributes: attributeColumns(dbf) };
}

interface SharedFile {
  /** The entries still to be opened. */
  users: Set<DataReadContext>;
  header?: Promise<ShpHeader>;
  reading?: Promise<MultiPatchShapefile>;
}

const sharedFiles = new WeakMap<object, Map<string, SharedFile>>();

const fileKey = ({ shp, dbf, prj, cpg }: ShapefileFiles): string => JSON.stringify([shp, dbf, prj, cpg]);

function claim(parts: ShapefileFiles, ctx: DataReadContext): SharedFile {
  const scope = ctx.scope ?? ctx;
  let files = sharedFiles.get(scope);
  if (!files) sharedFiles.set(scope, (files = new Map()));
  let shared = files.get(fileKey(parts));
  if (!shared) files.set(fileKey(parts), (shared = { users: new Set() }));
  shared.users.add(ctx);
  return shared;
}

/** Drops what was read once no entry is left to open it; opened layers hold what they use. */
function release(parts: ShapefileFiles, ctx: DataReadContext): void {
  const files = sharedFiles.get(ctx.scope ?? ctx);
  const shared = files?.get(fileKey(parts));
  shared?.users.delete(ctx);
  if (shared && shared.users.size === 0) files!.delete(fileKey(parts));
}

/** The header's box: with `where`, the whole file's is close enough. */
function headerBounds({ shapeType, box }: ShpHeader, unit: ShapefileMeshOptions['unit']): Bounds | null {
  if (shapeType !== MULTIPATCH) throw new Error(`not a multipatch shapefile: shape type ${shapeType}`);
  const scale = unit === 'm' ? METERS_TO_FEET : 1;
  const bounds: Bounds = [box.min[0], box.max[0], box.min[1], box.max[1], box.min[2] * scale, box.max[2] * scale];
  // An empty file's box is all zeros.
  const empty = bounds.slice(0, 4).every((v) => v === 0);
  return !empty && bounds.every((v) => Number.isFinite(v)) ? bounds : null;
}

export const shapefileMeshType: DataType = {
  id: SHAPEFILE_MESH,
  title: 'Multipatch shapefile',
  description: 'An ESRI multipatch shapefile of surfaces or bodies: .shp, with its .dbf, .prj, .cpg and .shx.',
  kind: 'mesh',
  extensions: ['shp'],
  defaults({ color, colorBy }, index): Partial<MeshSettings> {
    return {
      visible: true,
      color: isColor(color) ? color : PALETTE[index % PALETTE.length],
      ...(isColumnName(colorBy) ? { colorMode: 'property', property: colorBy } : {}),
    };
  },
  prepare(files, _options, ctx) {
    try {
      claim(shapefileFiles(files), ctx);
    } catch {
      // `open` reports what is wrong with the files.
    }
  },
  async extent(files, raw, ctx): Promise<Bounds | null> {
    const parts = shapefileFiles(files);
    const { unit } = checkShapefileMeshOptions(raw);
    const shared = claim(parts, ctx);
    const header = await (shared.header ??= readShp(parts.shp, ctx, true).then(readShpHeader));
    await checkShapefileCrs(parts.prj, header, ctx);
    return headerBounds(header, unit);
  },
  async open(files, raw, ctx): Promise<OpenedData> {
    const parts = shapefileFiles(files);
    const shared = claim(parts, ctx);
    try {
      const options = checkShapefileMeshOptions(raw);
      const { features, table, rowOf, warnings } = shapefileMesh(await (shared.reading ??= readFile(parts, ctx)), options);
      return {
        data: { kind: 'mesh', features, table },
        table,
        rowOf,
        mask: (selection) =>
          Uint8Array.from(features, ({ mesh }) => {
            const [xmin, xmax, ymin, ymax] = meshBounds(mesh);
            return selectionContains(selection, (xmin + xmax) / 2, (ymin + ymax) / 2) ? 1 : 0;
          }),
        warnings,
      };
    } finally {
      release(parts, ctx);
    }
  },
};
