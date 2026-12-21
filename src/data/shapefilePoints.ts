/**
 * The `shapefile-points` data type: an ESRI point shapefile as published. Positions are the
 * geometry's (x/y in the scene CRS, z in feet or metres, or a column named by the `z` option) and
 * the dBASE columns are channels the points can be colored by.
 */
import type { Bounds } from '@data-exp-lab/core';
import { parseDbf, readPoints, readShpHeader, type DbfTable, type ShpHeader } from '@data-exp-lab/formats';
import type { PointCloudData } from '@data-exp-lab/layers';
import { cellValue, MAX_CATEGORIES, type Column, type ColumnTable, type NumberColumn } from '@data-exp-lab/tables';
import { pointsMask } from '../analysis/select.ts';
import type { DataReadContext, DataType, OpenedData } from './dataTypes.ts';
import { placePoints, pointBounds } from './pointTable.ts';
import { checkShapefileCrs, readResponse, shapefileFiles, type ShapefileFiles } from './shapefileFiles.ts';

export const SHAPEFILE_POINTS = 'shapefile-points';
const OPTION_KEYS = new Set(['unit', 'z', 'missing', 'require']);
const POINT_Z = 11;
const METERS_TO_FEET = 1 / 0.3048;

export interface ShapefilePointOptions {
  /** Of z; feet by default. */
  unit?: 'ft' | 'm';
  /** A numeric column to take elevation from, in place of the geometry's z. */
  z?: string;
  /** By column name, the numbers that mean "no value". */
  missing?: Record<string, number[]>;
  /** Rows empty in any of these columns are not drawn. */
  require?: string[];
}

const isName = (v: unknown): v is string => typeof v === 'string' && v !== '';

/** Checks options from a layout (untrusted). */
export function checkShapefilePointOptions(raw: Readonly<Record<string, unknown>>): ShapefilePointOptions {
  for (const key of Object.keys(raw)) if (!OPTION_KEYS.has(key)) throw new Error(`unknown option ${JSON.stringify(key)}`);
  const { unit, z, missing, require } = raw;
  if (unit !== undefined && unit !== 'ft' && unit !== 'm') throw new Error('option unit must be "ft" or "m"');
  if (z !== undefined && !isName(z)) throw new Error('option z must be a column name');
  if (missing !== undefined) {
    const lists = typeof missing === 'object' && missing !== null && !Array.isArray(missing) ? Object.values(missing) : null;
    if (!lists?.every((l) => Array.isArray(l) && l.every((v) => Number.isFinite(v)))) {
      throw new Error('option missing must give a list of numbers for each column name');
    }
  }
  if (require !== undefined && !(Array.isArray(require) && require.every(isName))) throw new Error('option require must be a list of column names');
  return raw as ShapefilePointOptions;
}

/** dBASE numbers as number columns, everything else (text, dates, logical) as categories. */
function attributeColumns({ fields, values }: DbfTable): Column[] {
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

/** The shapes and attributes of one point shapefile, one entry per row of the table. */
export interface ShapefileRows {
  x: Float64Array;
  y: Float64Array;
  /** NaN where the file has none. */
  z: Float64Array;
  hasZ: boolean;
  /** Null with no `.dbf`. */
  attributes: Column[] | null;
}

async function readRows(files: ShapefileFiles, ctx: DataReadContext): Promise<ShapefileRows> {
  const bytes = async (file: string) => new Uint8Array(await (await readResponse(file, ctx)).arrayBuffer());
  const shp = await bytes(files.shp);
  const header = readShpHeader(shp);
  await checkShapefileCrs(files.prj, header, ctx);
  const shapes = readPoints(shp);
  const hasZ = header.shapeType === POINT_Z;
  if (files.dbf === undefined) return { ...shapes, hasZ, attributes: null };

  const cpg = files.cpg === undefined ? undefined : await (await readResponse(files.cpg, ctx)).text();
  const dbf = parseDbf(await bytes(files.dbf), { cpg });
  if (dbf.records !== shapes.x.length) throw new Error(`${files.dbf} has ${dbf.records} records and ${files.shp} ${shapes.x.length} shapes`);
  // Shapes of deleted records have no row.
  const take = (values: Float64Array) => Float64Array.from(dbf.recordNumbers, (n) => values[n - 1]);
  return { x: take(shapes.x), y: take(shapes.y), z: take(shapes.z), hasZ, attributes: attributeColumns(dbf) };
}

export interface ShapefilePoints {
  points: PointCloudData;
  table: ColumnTable;
  rowOf: Int32Array;
  warnings: string[];
}

/** Applies the options to what was read. */
export function shapefilePoints(rows: ShapefileRows, options: ShapefilePointOptions): ShapefilePoints {
  const attributes = [...(rows.attributes ?? [])];
  const find = (name: string, option: string): number => {
    const i = attributes.findIndex((c) => c.name === name);
    if (i < 0) throw new Error(`no column ${JSON.stringify(name)} for option ${option}${rows.attributes ? '' : ': no .dbf file is listed'}`);
    return i;
  };
  const numbers = (name: string, option: string): NumberColumn => {
    const column = attributes[find(name, option)];
    if (column.type !== 'number') throw new Error(`column ${JSON.stringify(name)} (option ${option}) is not numbers`);
    return column;
  };

  for (const [name, none] of Object.entries(options.missing ?? {})) {
    const column = numbers(name, 'missing');
    const empty = new Set(none);
    attributes[find(name, 'missing')] = { ...column, values: column.values.map((v) => (empty.has(v) ? NaN : v)) };
  }
  const required = (options.require ?? []).map((name) => attributes[find(name, 'require')]);
  if (options.z === undefined && !rows.hasZ) throw new Error('the shapefile has no z: name an elevation column with the z option');
  const z = options.z === undefined ? rows.z : numbers(options.z, 'z').values;

  const count = rows.x.length;
  const zs = Float64Array.from(z);
  let noShape = 0;
  let unfilled = 0;
  let noElevation = 0;
  for (let r = 0; r < count; r++) {
    if (!Number.isFinite(rows.x[r]) || !Number.isFinite(rows.y[r])) {
      noShape++;
    } else if (required.some((c) => cellValue(c, r) === null)) {
      unfilled++;
      zs[r] = NaN;
    } else if (!Number.isFinite(zs[r])) {
      noElevation++;
    }
  }
  const { points, rowOf } = placePoints(rows.x, rows.y, zs, options.unit, attributes);
  const reasons = [
    noShape && `${noShape} with no shape`,
    unfilled && `${unfilled} empty in a required column (${options.require?.join(', ')})`,
    noElevation && `${noElevation} with no elevation`,
  ].filter(Boolean);
  const warnings = reasons.length ? [`${count - rowOf.length} of ${count} rows are not drawn: ${reasons.join(', ')}`] : [];

  // The table gets the geometry too; an attribute of the same name keeps it.
  const taken = new Set(attributes.map((c) => c.name.toLowerCase()));
  const axes = rows.hasZ ? (['x', 'y', 'z'] as const) : (['x', 'y'] as const);
  const geometry: Column[] = axes.map((axis) => ({ name: taken.has(axis) ? `shape_${axis}` : axis, type: 'number', values: rows[axis] }));
  return { points, table: { rows: count, columns: [...geometry, ...attributes] }, rowOf, warnings };
}

/** Rows read for `extent` and not yet taken by `open`. */
const extentReads = new WeakMap<DataReadContext, Map<string, Promise<ShapefileRows>>>();

function checkInput(files: readonly string[], raw: Readonly<Record<string, unknown>>) {
  return { parts: shapefileFiles(files), options: checkShapefilePointOptions(raw), key: JSON.stringify(files) };
}

/** The header's box, without reading the points; its z is the geometry's. */
function headerBounds({ shapeType, box }: ShpHeader, unit: ShapefilePointOptions['unit']): Bounds | null {
  if (shapeType !== POINT_Z) throw new Error(`no point z in the shapefile (shape type ${shapeType}): name an elevation column with the z option`);
  const scale = unit === 'm' ? METERS_TO_FEET : 1;
  const bounds: Bounds = [box.min[0], box.max[0], box.min[1], box.max[1], box.min[2] * scale, box.max[2] * scale];
  // An empty file's box is all zeros.
  const empty = bounds.slice(0, 4).every((v) => v === 0);
  return !empty && bounds.every((v) => Number.isFinite(v)) ? bounds : null;
}

export const shapefilePointsType: DataType = {
  id: SHAPEFILE_POINTS,
  title: 'Point shapefile',
  description: 'An ESRI point shapefile: .shp, with its .dbf, .prj, .cpg and .shx; every attribute is a channel.',
  kind: 'points',
  extensions: ['shp'],
  defaults: { visible: true, pointSize: 4 },
  async extent(files, raw, ctx): Promise<Bounds | null> {
    const { parts, options, key } = checkInput(files, raw);
    // The header's z is not what is drawn when elevations come from a column or rows are held back.
    if (options.z !== undefined || options.require?.length) {
      const reading = readRows(parts, ctx);
      let reads = extentReads.get(ctx);
      if (!reads) extentReads.set(ctx, (reads = new Map()));
      reads.set(key, reading);
      return pointBounds(shapefilePoints(await reading, options).points);
    }
    const header = readShpHeader(new Uint8Array(await (await readResponse(parts.shp, ctx)).arrayBuffer()));
    await checkShapefileCrs(parts.prj, header, ctx);
    return headerBounds(header, options.unit);
  },
  async open(files, raw, ctx): Promise<OpenedData> {
    const { parts, options, key } = checkInput(files, raw);
    const held = extentReads.get(ctx)?.get(key);
    extentReads.get(ctx)?.delete(key);
    const { points, table, rowOf, warnings } = shapefilePoints(await (held ?? readRows(parts, ctx)), options);
    return {
      data: { kind: 'points', points },
      table,
      rowOf,
      mask: (selection) => pointsMask(points.positions, points.origin, selection),
      warnings,
    };
  },
};
