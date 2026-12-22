/**
 * The `shapefile-mesh` data type: an ESRI multipatch shapefile as published, as a mesh layer of its
 * features (all, or those the `where` option names), with their dBASE attributes. x/y are in the
 * scene CRS and z in feet or metres. Entries that list the same files share one read of them.
 *
 * With the `simplify` option a file of any size is read feature by feature: the table and extent
 * first, from the `.dbf`, `.shx` and `.shp` header, and then each record by byte ranges.
 */
import type { Bounds } from '@data-exp-lab/core';
import { readMultiPatch, readShpHeader, readShx, type ShpHeader, type ShxIndex, type TriangleMesh } from '@data-exp-lab/formats';
import { meshBounds, triangleCount, type MeshFeature } from '@data-exp-lab/layers';
import { cellValue, type Column, type ColumnTable } from '@data-exp-lab/tables';
import { selectionContains } from '../analysis/select.ts';
import type { MeshSettings } from '../model/document.ts';
import { createMeshWorker } from './createMeshWorker.ts';
import type { DataReadContext, DataType, OpenedData, StreamSink } from './dataTypes.ts';
import { createByteGate, createMeshPool, meshWorkerCount, type ByteGate, type MeshPool, type MeshWorker } from './meshPool.ts';
import { rangeIgnored, readFullRecord, streamMeshRecords } from './meshStream.ts';
import { PALETTE } from './palette.ts';
import { attributeColumns, checkShapefileCrs, readDbf, readResponse, shapefileFiles, type ShapefileFiles } from './shapefileFiles.ts';

export const SHAPEFILE_MESH = 'shapefile-mesh';
export const MAX_SHP_BYTES = 200 * 1024 * 1024;
const OPTION_KEYS = new Set(['unit', 'where', 'color', 'colorBy', 'simplify']);
const MULTIPATCH = 31;
const HEADER_BYTES = 100;
const METERS_TO_FEET = 1 / 0.3048;
/** Bytes being fetched and parsed at once. */
const MAX_BYTES_IN_FLIGHT = 150 * 1024 * 1024;
/** Neighboring records share a request up to this size. */
const RANGE_BYTES = 8 * 1024 * 1024;
const MAX_FAILURE_WARNINGS = 50;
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
  /** The largest error allowed, in feet: features are read one by one and simplified. */
  simplify?: number;
}

const isColor = (v: unknown): v is string => typeof v === 'string' && HEX.test(v);
const isColumnName = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= 500;
const isValue = (v: unknown): v is Value => typeof v === 'string' || Number.isFinite(v);

/** Checks options from a layout (untrusted). */
export function checkShapefileMeshOptions(raw: Readonly<Record<string, unknown>>): ShapefileMeshOptions {
  for (const key of Object.keys(raw)) if (!OPTION_KEYS.has(key)) throw new Error(`unknown option ${JSON.stringify(key)}`);
  const { unit, where, color, colorBy, simplify } = raw;
  if (simplify !== undefined && !(typeof simplify === 'number' && Number.isFinite(simplify) && simplify > 0)) {
    throw new Error('option simplify must be a positive number of feet');
  }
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

/** The part of a shapefile that decides which records a layer has. */
type ShapefileRows = Pick<MultiPatchShapefile, 'recordNumbers' | 'attributes'>;

export interface ShapefileMesh {
  features: MeshFeature[];
  /** The attributes of the layer's features, including any with no triangles. */
  table: ColumnTable;
  /** The table row of each feature. */
  rowOf: Int32Array;
  warnings: string[];
}

const noDbf = (file: ShapefileRows): string => (file.attributes ? '' : ': no .dbf file is listed');

/** The rows that `where` keeps. */
function matching(file: ShapefileRows, where: NonNullable<ShapefileMeshOptions['where']>): number[] {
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

/** The layer's rows of the file, and its table of their attributes. */
function layerRows(file: ShapefileRows, options: ShapefileMeshOptions): { rows: number[]; table: ColumnTable } {
  const rows = matching(file, options.where ?? {});
  if (options.colorBy !== undefined && !file.attributes?.some((c) => c.name === options.colorBy)) {
    throw new Error(`option colorBy: no column ${JSON.stringify(options.colorBy)}${noDbf(file)}`);
  }
  return { rows, table: { rows: rows.length, columns: (file.attributes ?? []).map((c) => takeRows(c, rows)) } };
}

const emptyWarning = (empty: number, of: number): string => `${empty} of ${of} features have no triangles and are not drawn`;
const ringWarning = (rings: number): string => `${rings} ring parts in the file are skipped: only triangle strips, fans and lists are drawn`;

/** Applies the options to what was read. */
export function shapefileMesh(file: MultiPatchShapefile, options: ShapefileMeshOptions): ShapefileMesh {
  const { rows, table } = layerRows(file, options);
  const features: MeshFeature[] = [];
  let empty = 0;
  rows.forEach((source, row) => {
    const mesh = file.meshes[file.recordNumbers[source] - 1];
    if (triangleCount(mesh) === 0) empty++;
    else features.push({ row, mesh: options.unit === 'm' ? fromMeters(mesh) : mesh });
  });
  const warnings: string[] = [];
  if (empty) warnings.push(emptyWarning(empty, rows.length));
  if (file.skippedRings) warnings.push(ringWarning(file.skippedRings));
  return {
    features,
    table,
    rowOf: Int32Array.from(features, (f) => f.row),
    warnings,
  };
}

function checkSize(file: string, bytes: number | null): void {
  if (bytes === null || !(bytes > MAX_SHP_BYTES)) return;
  const mb = (n: number) => Math.ceil(n / 1024 / 1024);
  throw new Error(
    `${file} is ${mb(bytes)} MB; a .shp over ${mb(MAX_SHP_BYTES)} MB is not read whole. The option "simplify" ` +
      '(the largest error allowed, in feet; 50 is a sensible value) reads it feature by feature, with its .shx',
  );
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

const declaredSize = (header: Uint8Array): number => new DataView(header.buffer, header.byteOffset).getInt32(24) * 2;

/**
 * A `.shp`. One over the size limit is refused from the response headers, or else from the length
 * its header declares, without downloading the rest.
 */
async function readShp(file: string, ctx: DataReadContext): Promise<Uint8Array> {
  const response = await readResponse(file, ctx);
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array(0);
  let out = new Uint8Array(HEADER_BYTES);
  let length = 0;
  /** Whether `out` has its final size. */
  let sized = false;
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
          const size = declaredSize(out);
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
    if (length >= HEADER_BYTES) checkSize(file, declaredSize(out));
  } finally {
    void reader.cancel().catch(() => {});
  }
  return out.subarray(0, length);
}

interface Header {
  header: ShpHeader;
  /** The `.shp`'s bytes as the response gives them, or null; and as its header declares them. */
  total: number | null;
  declared: number;
}

/** A `.shp`'s header. With `ranged`, a server that answers with the whole file is refused unread. */
async function readHeader(file: string, ctx: DataReadContext, ranged: boolean): Promise<Header> {
  const response = await readResponse(file, ctx, { headers: { Range: `bytes=0-${HEADER_BYTES - 1}` } });
  if (ranged && response.status !== 206) {
    void response.body?.cancel().catch(() => {});
    throw new Error(rangeIgnored(file));
  }
  const bytes = new Uint8Array(HEADER_BYTES);
  let length = 0;
  const reader = response.body?.getReader();
  try {
    while (reader && length < HEADER_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      const part = value.subarray(0, HEADER_BYTES - length);
      bytes.set(part, length);
      length += part.length;
    }
  } finally {
    void reader?.cancel().catch(() => {});
  }
  const header = readShpHeader(bytes.subarray(0, length));
  return { header, total: totalSize(response), declared: declaredSize(bytes) };
}

/** The header, read once for the entries of a file that ask the same way, and held to the size limit unless simplifying. */
async function headerOf(parts: ShapefileFiles, ctx: DataReadContext, shared: SharedFile, simplify: boolean): Promise<Header> {
  if (simplify) return (shared.rangedHeader ??= readHeader(parts.shp, ctx, true));
  const read = await (shared.header ??= readHeader(parts.shp, ctx, false));
  checkSize(parts.shp, read.total);
  checkSize(parts.shp, read.declared);
  return read;
}

async function readFile(parts: ShapefileFiles, ctx: DataReadContext): Promise<MultiPatchShapefile> {
  const shp = await readShp(parts.shp, ctx);
  await checkShapefileCrs(parts.prj, readShpHeader(shp), ctx);
  const { meshes, skippedRings } = readMultiPatch(shp);
  if (parts.dbf === undefined) return { meshes, skippedRings, recordNumbers: Uint32Array.from(meshes, (_, i) => i + 1), attributes: null };
  const dbf = await readDbf(parts.dbf, parts.cpg, ctx);
  if (dbf.records !== meshes.length) throw new Error(`${parts.dbf} has ${dbf.records} records and ${parts.shp} ${meshes.length} shapes`);
  return { meshes, skippedRings, recordNumbers: dbf.recordNumbers, attributes: attributeColumns(dbf) };
}

/** What is read of a shapefile before any geometry, to read it feature by feature. */
interface IndexedShapefile extends ShapefileRows {
  index: ShxIndex;
  header: Header;
}

interface SharedFile {
  /** The entries still to be opened. */
  users: Set<DataReadContext>;
  header?: Promise<Header>;
  rangedHeader?: Promise<Header>;
  reading?: Promise<MultiPatchShapefile>;
  indexing?: Promise<IndexedShapefile>;
}

async function readIndex(parts: ShapefileFiles & { shx: string }, ctx: DataReadContext, header: Header): Promise<IndexedShapefile> {
  const { shapeType } = header.header;
  if (shapeType !== MULTIPATCH) throw new Error(`not a multipatch shapefile: shape type ${shapeType}`);
  await checkShapefileCrs(parts.prj, header.header, ctx);
  const index = readShx(new Uint8Array(await (await readResponse(parts.shx, ctx)).arrayBuffer()));
  const count = index.offsets.length;
  if (parts.dbf === undefined) return { index, header, recordNumbers: Uint32Array.from({ length: count }, (_, i) => i + 1), attributes: null };
  const dbf = await readDbf(parts.dbf, parts.cpg, ctx);
  if (dbf.records !== count) throw new Error(`${parts.dbf} has ${dbf.records} records and ${parts.shx} ${count} shapes`);
  return { index, header, recordNumbers: dbf.recordNumbers, attributes: attributeColumns(dbf) };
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

const maskOf =
  (features: readonly MeshFeature[]): OpenedData['mask'] =>
  (selection) =>
    Uint8Array.from(features, ({ mesh }) => {
      const [xmin, xmax, ymin, ymax] = meshBounds(mesh);
      return selectionContains(selection, (xmin + xmax) / 2, (ymin + ymax) / 2) ? 1 : 0;
    });

/** What reads large files: the layers of one data type share it. */
interface Streaming {
  pool: MeshPool;
  gate: ByteGate;
  rangeBytes: number;
}

/** A layer with its table and extent, whose features `stream` reads. */
function openStreamed(
  shp: string,
  file: IndexedShapefile,
  options: ShapefileMeshOptions & { simplify: number },
  ctx: DataReadContext,
  { pool, gate, rangeBytes }: Streaming,
): OpenedData {
  const { rows, table } = layerRows(file, options);
  const size = file.header.total ?? file.header.declared;
  const { offsets, lengths } = file.index;
  /** The table row of each record still to be read, and records the index puts outside the file. */
  const wanted = new Map<number, number>();
  const outside: number[] = [];
  rows.forEach((source, row) => {
    const record = file.recordNumbers[source] - 1;
    if (offsets[record] + 8 + lengths[record] <= size) wanted.set(record, row);
    else outside.push(record);
  });

  const features: MeshFeature[] = [];
  const rowOf = new Int32Array(rows.length);
  let done = 0;
  let empty = 0;
  let rings = 0;
  let failures = 0;

  // The error limit is in feet, so x/y go by the scene's unit and z by the entry's.
  const meters = ctx.transform?.linearUnitMeters;
  const horizontal = meters === undefined ? 1 : meters * METERS_TO_FEET;
  const scale: [number, number, number] = [horizontal, horizontal, options.unit === 'm' ? METERS_TO_FEET : 1];

  async function stream(sink: StreamSink, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    const fail = (record: number, message: string) => {
      done++;
      failures++;
      if (failures <= MAX_FAILURE_WARNINGS) sink.warn(`record ${record + 1} is not drawn: ${message}`);
      else if (failures === MAX_FAILURE_WARNINGS + 1) sink.warn('more records failed; they are not listed');
      sink.progress(done, rows.length);
    };
    for (const record of outside.splice(0)) fail(record, 'the .shx puts it outside the .shp');
    sink.progress(done, rows.length);
    if (wanted.size === 0) return;
    await streamMeshRecords(
      {
        shp,
        index: file.index,
        wanted: new Set(wanted.keys()),
        read: ctx.read,
        maxError: options.simplify,
        scale,
        rangeBytes,
        onRecord(record, result) {
          const row = wanted.get(record);
          if (row === undefined) return;
          wanted.delete(record);
          done++;
          rings += result.skippedRings;
          if (triangleCount(result.mesh) === 0) empty++;
          else {
            const feature = { row, mesh: options.unit === 'm' ? fromMeters(result.mesh) : result.mesh };
            rowOf[features.length] = row;
            features.push(feature);
            sink.feature(feature);
          }
          sink.progress(done, rows.length);
        },
        onFailure(record, message) {
          if (wanted.delete(record)) fail(record, message);
        },
      },
      pool,
      gate,
      signal,
    );
    if (wanted.size === 0) {
      if (empty) sink.warn(emptyWarning(empty, rows.length));
      if (rings) sink.warn(ringWarning(rings));
    }
  }

  return {
    data: { kind: 'mesh', features, table },
    table,
    get rowOf() {
      return rowOf.subarray(0, features.length);
    },
    mask: maskOf(features),
    warnings: [],
    bounds: headerBounds(file.header.header, options.unit),
    stream,
    async fullDetail(row, signal) {
      const source = rows[row];
      if (source === undefined) throw new Error(`there is no feature at row ${row}`);
      const { mesh } = await readFullRecord({ shp, index: file.index, read: ctx.read }, file.recordNumbers[source] - 1, pool, gate, signal);
      return options.unit === 'm' ? fromMeters(mesh) : mesh;
    },
  };
}

export interface ShapefileMeshTypeOptions {
  createWorker: () => MeshWorker;
  workers: number;
  maxBytesInFlight?: number;
  rangeBytes?: number;
}

export function createShapefileMeshType({ createWorker, workers, maxBytesInFlight = MAX_BYTES_IN_FLIGHT, rangeBytes = RANGE_BYTES }: ShapefileMeshTypeOptions): DataType {
  const streaming: Streaming = { pool: createMeshPool(createWorker, workers), gate: createByteGate(maxBytesInFlight, workers + 2), rangeBytes };
  return {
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
      const { unit, simplify } = checkShapefileMeshOptions(raw);
      const shared = claim(parts, ctx);
      const { header } = await headerOf(parts, ctx, shared, simplify !== undefined);
      await checkShapefileCrs(parts.prj, header, ctx);
      return headerBounds(header, unit);
    },
    async open(files, raw, ctx): Promise<OpenedData> {
      const parts = shapefileFiles(files);
      const shared = claim(parts, ctx);
      try {
        const options = checkShapefileMeshOptions(raw);
        const { simplify } = options;
        if (simplify !== undefined) {
          const { shx } = parts;
          if (shx === undefined) throw new Error('option simplify needs the .shx file to be listed');
          const header = await headerOf(parts, ctx, shared, true);
          const file = await (shared.indexing ??= readIndex({ ...parts, shx }, ctx, header));
          return openStreamed(parts.shp, file, { ...options, simplify }, ctx, streaming);
        }
        const { features, table, rowOf, warnings } = shapefileMesh(await (shared.reading ??= readFile(parts, ctx)), options);
        return {
          data: { kind: 'mesh', features, table },
          table,
          rowOf,
          mask: maskOf(features),
          warnings,
        };
      } finally {
        release(parts, ctx);
      }
    },
  };
}

export const shapefileMeshType: DataType = createShapefileMeshType({
  createWorker: createMeshWorker,
  workers: meshWorkerCount(globalThis.navigator?.hardwareConcurrency, (globalThis.navigator as { deviceMemory?: number } | undefined)?.deviceMemory),
});
