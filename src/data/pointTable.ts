/**
 * The `point-table` data type: delimited text (CSV, TSV, ...) with one point per row. Coordinates
 * are scene x/y (in the scene CRS's unit) or longitude and latitude, and z is elevation in feet
 * (or metres); the columns are found from their names unless the options name them. Every other
 * column is a channel the points can be colored by.
 */
import type { Bounds } from '@data-exp-lab/core';
import type { SceneTransform } from '@data-exp-lab/geo';
import type { PointCloudData } from '@data-exp-lab/layers';
import { detectRoles, readDelimited, takeRows, type Column, type ColumnTable, type NumberColumn } from '@data-exp-lab/tables';
import { pointsMask } from '../analysis/select.ts';
import type { DataReadContext, DataType, OpenedData } from './dataTypes.ts';

export const POINT_TABLE = 'point-table';
const METERS_TO_FEET = 1 / 0.3048;
const OPTION_KEYS = new Set(['delimiter', 'x', 'y', 'z', 'lon', 'lat', 'unit']);

export interface PointTableOptions {
  delimiter?: string;
  x?: string;
  y?: string;
  z?: string;
  lon?: string;
  lat?: string;
  /** Of z; feet by default. */
  unit?: 'ft' | 'm';
}

/** Checks options from a layout (untrusted). */
export function checkPointTableOptions(raw: Readonly<Record<string, unknown>>): PointTableOptions {
  for (const key of Object.keys(raw)) if (!OPTION_KEYS.has(key)) throw new Error(`unknown option ${JSON.stringify(key)}`);
  for (const key of ['delimiter', 'x', 'y', 'z', 'lon', 'lat'] as const) {
    if (raw[key] !== undefined && (typeof raw[key] !== 'string' || raw[key] === '')) throw new Error(`option ${key} must be a column name`);
  }
  if (raw.delimiter !== undefined && (raw.delimiter as string).length !== 1) throw new Error('option delimiter must be one character');
  if (raw.unit !== undefined && raw.unit !== 'ft' && raw.unit !== 'm') throw new Error('option unit must be "ft" or "m"');
  return raw as PointTableOptions;
}

export interface TablePoints {
  points: PointCloudData;
  rowOf: Int32Array;
  warnings: string[];
}

/** The table's rows as points; rows without a full position are left out. */
export function pointsFromTable(table: ColumnTable, options: PointTableOptions, transform: Pick<SceneTransform, 'lonLatToSceneBatch'> | null): TablePoints {
  const names = table.columns.map((c) => c.name);
  const found = detectRoles(names);
  const pick = (name: string | undefined, what: string): NumberColumn | undefined => {
    if (name === undefined) return undefined;
    const column = table.columns.find((c) => c.name === name);
    if (!column) throw new Error(`no column ${JSON.stringify(name)} for ${what}`);
    if (column.type !== 'number') throw new Error(`column ${JSON.stringify(name)} (${what}) is not numbers`);
    return column;
  };
  const explicitLonLat = options.lon !== undefined || options.lat !== undefined;
  const explicitXY = options.x !== undefined || options.y !== undefined;
  const useLonLat = explicitLonLat || (!explicitXY && !(found.x && found.y) && Boolean(found.lon && found.lat));
  const a = useLonLat ? pick(options.lon ?? found.lon, 'longitude') : pick(options.x ?? found.x, 'x');
  const b = useLonLat ? pick(options.lat ?? found.lat, 'latitude') : pick(options.y ?? found.y, 'y');
  const z = pick(options.z ?? found.z, 'elevation');
  if (!a || !b) throw new Error('no coordinate columns: name them x and y (or easting and northing), or lon and lat, or set the x and y options');
  if (!z) throw new Error('no elevation column: name it z or elevation, or set the z option');
  if (useLonLat && !transform) throw new Error('longitude and latitude need the coordinate system');

  const xs = Float64Array.from(a.values);
  const ys = Float64Array.from(b.values);
  if (useLonLat) transform!.lonLatToSceneBatch(xs, ys);
  // Positions and ids are not channels, whichever coordinates were used.
  const coordinates = new Set([a.name, b.name, z.name, found.x, found.y, found.z, found.lon, found.lat, found.id]);
  const channels = table.columns.filter((c) => !coordinates.has(c.name));
  const { points, rowOf } = placePoints(xs, ys, z.values, options.unit, channels);
  const left = table.rows - rowOf.length;
  const warnings = left ? [`${left} of ${table.rows} rows have no position and are left out`] : [];
  return { points, rowOf, warnings };
}

/**
 * The rows with a finite x, y (scene units) and z (in `unit`) as points, with `channels` (one
 * value per row) cut to those rows.
 */
export function placePoints(
  xs: Float64Array,
  ys: Float64Array,
  zs: Float64Array,
  unit: 'ft' | 'm' | undefined,
  channels: readonly Column[],
): { points: PointCloudData; rowOf: Int32Array } {
  const scale = unit === 'm' ? METERS_TO_FEET : 1;
  const rows = xs.length;
  const kept: number[] = [];
  let sx = 0;
  let sy = 0;
  for (let r = 0; r < rows; r++) {
    if (Number.isFinite(xs[r]) && Number.isFinite(ys[r]) && Number.isFinite(zs[r])) {
      kept.push(r);
      sx += xs[r];
      sy += ys[r];
    }
  }
  const n = kept.length;
  // Float32 positions keep their precision relative to an origin near the points.
  const origin: [number, number, number] = n ? [Math.round(sx / n), Math.round(sy / n), 0] : [0, 0, 0];
  const positions = new Float32Array(3 * n);
  const elevations = new Float32Array(n);
  const rowOf = Int32Array.from(kept);
  kept.forEach((r, k) => {
    const elevation = zs[r] * scale;
    positions[3 * k] = xs[r] - origin[0];
    positions[3 * k + 1] = ys[r] - origin[1];
    positions[3 * k + 2] = elevation;
    elevations[k] = elevation;
  });
  return { points: { positions, origin, elevations, channels: channels.map((c) => (n === rows ? c : takeRows(c, rowOf))) }, rowOf };
}

export function pointBounds({ positions, origin, elevations }: PointCloudData): Bounds | null {
  if (elevations.length === 0) return null;
  const b: Bounds = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
  for (let k = 0; k < elevations.length; k++) {
    const x = positions[3 * k] + origin[0];
    const y = positions[3 * k + 1] + origin[1];
    b[0] = Math.min(b[0], x);
    b[1] = Math.max(b[1], x);
    b[2] = Math.min(b[2], y);
    b[3] = Math.max(b[3], y);
    b[4] = Math.min(b[4], elevations[k]);
    b[5] = Math.max(b[5], elevations[k]);
  }
  return b;
}

/** Tables read for `extent` and not yet taken by `open`. */
const extentReads = new WeakMap<DataReadContext, Map<string, Promise<ColumnTable>>>();

async function readTable(file: string, delimiter: string | undefined, ctx: DataReadContext): Promise<ColumnTable> {
  const response = await ctx.read(file);
  if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
  return readDelimited(await response.text(), { delimiter });
}

function checkInput(files: readonly string[], raw: Readonly<Record<string, unknown>>): { file: string; options: PointTableOptions; key: string } {
  const options = checkPointTableOptions(raw);
  if (files.length !== 1) throw new Error('a point table is one file');
  return { file: files[0], options, key: JSON.stringify([files[0], options.delimiter]) };
}

export const pointTableType: DataType = {
  id: POINT_TABLE,
  title: 'Point table',
  description: 'Delimited text (CSV, TSV) with one point per row: x and y (or lon and lat), elevation, and any other columns as channels.',
  kind: 'points',
  extensions: ['csv', 'tsv', 'txt'],
  defaults: { visible: true, pointSize: 4 },
  async extent(files, raw, ctx): Promise<Bounds | null> {
    const { file, options, key } = checkInput(files, raw);
    const reading = readTable(file, options.delimiter, ctx);
    let reads = extentReads.get(ctx);
    if (!reads) extentReads.set(ctx, (reads = new Map()));
    reads.set(key, reading);
    return pointBounds(pointsFromTable(await reading, options, ctx.transform).points);
  },
  async open(files, raw, ctx): Promise<OpenedData> {
    const { file, options, key } = checkInput(files, raw);
    const held = extentReads.get(ctx)?.get(key);
    extentReads.get(ctx)?.delete(key);
    const table = await (held ?? readTable(file, options.delimiter, ctx));
    const { points, rowOf, warnings } = pointsFromTable(table, options, ctx.transform);
    return {
      data: { kind: 'points', points },
      table,
      rowOf,
      mask: (selection) => pointsMask(points.positions, points.origin, selection),
      warnings,
    };
  },
};
