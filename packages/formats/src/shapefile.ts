/**
 * ESRI shapefiles of points and multipatch surfaces. The bytes are untrusted: counts and offsets
 * are checked against what is there before anything is allocated.
 */
import type { Vec3 } from '@data-exp-lab/core';

const HEADER_BYTES = 100;
const FILE_CODE = 9994;
const NULL_SHAPE = 0;
const POINT = 1;
const POINT_Z = 11;
const POINT_M = 21;
const MULTIPATCH = 31;
/** Bytes of a multipatch record before its part starts. */
const MULTIPATCH_FIXED = 44;

const TRIANGLE_STRIP = 0;
const TRIANGLE_FAN = 1;
const FIRST_RING = 2;
const LAST_RING = 5;
const TRIANGLES = 6;

export interface ShpHeader {
  shapeType: number;
  box: { min: Vec3; max: Vec3 };
}

export interface ShxIndex {
  /** Byte offset in the `.shp` of each record's 8-byte header. */
  offsets: Uint32Array;
  /** Bytes of each record's content, which follows its header. */
  lengths: Uint32Array;
}

/** One entry per record. NaN for null shapes, and in `z` for points that have none (types 1 and 21). */
export interface ShpPoints {
  x: Float64Array;
  y: Float64Array;
  z: Float64Array;
}

export interface TriangleMesh {
  origin: Vec3;
  /** x, y, z of each vertex, relative to `origin`. */
  positions: Float32Array;
  /** Three vertices per triangle, in no particular winding direction. */
  indices: Uint32Array;
}

export interface MultiPatchRecord {
  mesh: TriangleMesh;
  /** Ring parts (types 2 to 5), which are not triangulated. */
  skippedRings: number;
}

export interface MultiPatchFile {
  /** One per record, empty for null shapes, so indices match the table. */
  meshes: TriangleMesh[];
  skippedRings: number;
}

const viewOf = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** The header shared by `.shp` and `.shx`, with the file length in bytes that it declares. */
function readHeader(bytes: Uint8Array): ShpHeader & { fileLength: number } {
  if (bytes.length < HEADER_BYTES) throw new Error(`shapefile is truncated: ${bytes.length} bytes, shorter than the ${HEADER_BYTES}-byte header`);
  const view = viewOf(bytes);
  const code = view.getInt32(0);
  if (code !== FILE_CODE) throw new Error(`not a shapefile: file code ${code}, expected ${FILE_CODE}`);
  const fileLength = view.getInt32(24) * 2;
  if (fileLength < HEADER_BYTES) throw new Error(`shapefile declares an impossible length of ${fileLength} bytes`);
  const d = (at: number) => view.getFloat64(at, true);
  return { shapeType: view.getInt32(32, true), box: { min: [d(36), d(44), d(68)], max: [d(52), d(60), d(76)] }, fileLength };
}

/** Needs only the first 100 bytes of a `.shp` or `.shx`. */
export function readShpHeader(bytes: Uint8Array): ShpHeader {
  const { shapeType, box } = readHeader(bytes);
  return { shapeType, box };
}

function wholeFile(bytes: Uint8Array): ReturnType<typeof readHeader> {
  const header = readHeader(bytes);
  if (header.fileLength > bytes.length) throw new Error(`shapefile is truncated: ${bytes.length} of ${header.fileLength} bytes`);
  return header;
}

export function readShx(bytes: Uint8Array): ShxIndex {
  const { fileLength } = wholeFile(bytes);
  if ((fileLength - HEADER_BYTES) % 8 !== 0) throw new Error(`shapefile index length ${fileLength} does not hold a whole number of entries`);
  const count = (fileLength - HEADER_BYTES) / 8;
  const view = viewOf(bytes);
  const offsets = new Uint32Array(count);
  const lengths = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    const offset = view.getInt32(HEADER_BYTES + i * 8) * 2;
    const length = view.getInt32(HEADER_BYTES + i * 8 + 4) * 2;
    if (offset < HEADER_BYTES || length < 0) throw new Error(`shapefile index entry ${i + 1} is impossible: offset ${offset}, length ${length}`);
    offsets[i] = offset;
    lengths[i] = length;
  }
  return { offsets, lengths };
}

/** The content of every record of a `.shp`, in file order. */
function records(bytes: Uint8Array, fileLength: number): Uint8Array[] {
  const view = viewOf(bytes);
  const out: Uint8Array[] = [];
  let at = HEADER_BYTES;
  while (at < fileLength) {
    const n = out.length + 1;
    if (at + 8 > fileLength) throw new Error(`shapefile is truncated in the header of record ${n}`);
    const length = view.getInt32(at + 4) * 2;
    if (length < 4 || length > fileLength - at - 8) throw new Error(`record ${n} has an impossible length of ${length} bytes`);
    out.push(bytes.subarray(at + 8, at + 8 + length));
    at += 8 + length;
  }
  return out;
}

export function readPoints(bytes: Uint8Array): ShpPoints {
  const { shapeType, fileLength } = wholeFile(bytes);
  if (shapeType !== POINT && shapeType !== POINT_Z && shapeType !== POINT_M) throw new Error(`not a point shapefile: shape type ${shapeType}`);
  const needed = shapeType === POINT_Z ? 28 : 20;
  const contents = records(bytes, fileLength);
  const x = new Float64Array(contents.length).fill(NaN);
  const y = new Float64Array(contents.length).fill(NaN);
  const z = new Float64Array(contents.length).fill(NaN);
  contents.forEach((content, i) => {
    const view = viewOf(content);
    const type = view.getInt32(0, true);
    if (type === NULL_SHAPE) return;
    if (type !== shapeType) throw new Error(`record ${i + 1} has shape type ${type} in a file of type ${shapeType}`);
    if (content.length < needed) throw new Error(`record ${i + 1} is too short for a point: ${content.length} bytes`);
    x[i] = view.getFloat64(4, true);
    y[i] = view.getFloat64(12, true);
    if (type === POINT_Z) z[i] = view.getFloat64(20, true);
  });
  return { x, y, z };
}

/**
 * For each of the `count` points of `xyz`, the index of the first point with exactly the same
 * coordinates. An open-addressing table in a typed array, so it stays linear without an object or
 * string per vertex.
 */
function firstEqual(xyz: Float64Array, count: number): Uint32Array {
  let size = 16;
  while (size < count * 2) size *= 2;
  /** Point index plus one; 0 is an empty slot. */
  const table = new Uint32Array(size);
  const first = new Uint32Array(count);
  const scratch = new Float64Array(3);
  const words = new Uint32Array(scratch.buffer);
  for (let i = 0; i < count; i++) {
    // Adding 0 turns -0 into 0, which compares equal but has other bits.
    for (let c = 0; c < 3; c++) scratch[c] = xyz[3 * i + c] + 0;
    let hash = 0;
    for (let w = 0; w < 6; w++) {
      hash = Math.imul(hash ^ words[w], 0x9e3779b1);
      hash ^= hash >>> 15;
    }
    let slot = (hash >>> 0) & (size - 1);
    for (;;) {
      const j = table[slot] - 1;
      if (j < 0) {
        table[slot] = i + 1;
        first[i] = i;
        break;
      }
      if (xyz[3 * j] === xyz[3 * i] && xyz[3 * j + 1] === xyz[3 * i + 1] && xyz[3 * j + 2] === xyz[3 * i + 2]) {
        first[i] = j;
        break;
      }
      slot = (slot + 1) & (size - 1);
    }
  }
  return first;
}

/** A mesh of the vertices that `corners` (point indices into `xyz`, rewritten in place) use. */
function buildMesh(xyz: Float64Array, corners: Uint32Array): TriangleMesh {
  /** Vertex number plus one of each point used so far. */
  const vertexOf = new Uint32Array(xyz.length / 3);
  const points = new Uint32Array(xyz.length / 3);
  let used = 0;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < corners.length; k++) {
    const p = corners[k];
    if (vertexOf[p] === 0) {
      points[used] = p;
      vertexOf[p] = ++used;
      for (let c = 0; c < 3; c++) {
        min[c] = Math.min(min[c], xyz[3 * p + c]);
        max[c] = Math.max(max[c], xyz[3 * p + c]);
      }
    }
    corners[k] = vertexOf[p] - 1;
  }
  const origin: Vec3 = used ? [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2] : [0, 0, 0];
  const positions = new Float32Array(used * 3);
  for (let v = 0; v < used; v++) {
    for (let c = 0; c < 3; c++) positions[3 * v + c] = xyz[3 * points[v] + c] - origin[c];
  }
  return { origin, positions, indices: corners };
}

const emptyMesh = (): TriangleMesh => ({ origin: [0, 0, 0], positions: new Float32Array(0), indices: new Uint32Array(0) });

/** One type 31 record's content (without the 8-byte record header), or a null shape's. */
export function parseMultiPatchRecord(content: Uint8Array): MultiPatchRecord {
  if (content.length < 4) throw new Error(`multipatch record is truncated: ${content.length} bytes`);
  const view = viewOf(content);
  const type = view.getInt32(0, true);
  if (type === NULL_SHAPE) return { mesh: emptyMesh(), skippedRings: 0 };
  if (type !== MULTIPATCH) throw new Error(`not a multipatch record: shape type ${type}`);
  if (content.length < MULTIPATCH_FIXED) throw new Error(`multipatch record is truncated: ${content.length} bytes`);
  const numParts = view.getInt32(36, true);
  const numPoints = view.getInt32(40, true);
  // Parts, part types, xy pairs, z range and z; any M values after them are ignored.
  const needed = MULTIPATCH_FIXED + numParts * 8 + numPoints * 24 + 16;
  if (numParts < 0 || numPoints < 0 || needed > content.length) {
    throw new Error(`multipatch record has impossible counts: ${numParts} parts and ${numPoints} points in ${content.length} bytes`);
  }

  const partsAt = MULTIPATCH_FIXED;
  const typesAt = partsAt + numParts * 4;
  const xyAt = typesAt + numParts * 4;
  const zAt = xyAt + numPoints * 16 + 16;
  const xyz = new Float64Array(numPoints * 3);
  for (let i = 0; i < numPoints; i++) {
    const x = view.getFloat64(xyAt + 16 * i, true);
    const y = view.getFloat64(xyAt + 16 * i + 8, true);
    const z = view.getFloat64(zAt + 8 * i, true);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) throw new Error(`multipatch point ${i} has a coordinate that is not a number`);
    xyz[3 * i] = x;
    xyz[3 * i + 1] = y;
    xyz[3 * i + 2] = z;
  }
  const first = firstEqual(xyz, numPoints);

  // Parts do not overlap, and none makes more triangles than it has points.
  const corners = new Uint32Array(numPoints * 3);
  let n = 0;
  const triangle = (i: number, j: number, k: number) => {
    const a = first[i];
    const b = first[j];
    const c = first[k];
    if (a === b || b === c || a === c) return;
    corners[n++] = a;
    corners[n++] = b;
    corners[n++] = c;
  };
  let skippedRings = 0;
  let previous = 0;
  for (let part = 0; part < numParts; part++) {
    const start = view.getInt32(partsAt + 4 * part, true);
    const end = part + 1 < numParts ? view.getInt32(partsAt + 4 * (part + 1), true) : numPoints;
    if (start < previous || end < start || end > numPoints) throw new Error(`multipatch part ${part} has impossible bounds ${start} to ${end} of ${numPoints} points`);
    previous = end;
    const partType = view.getInt32(typesAt + 4 * part, true);
    if (partType === TRIANGLE_STRIP) {
      for (let i = start + 2; i < end; i++) triangle(i - 2, i - 1, i);
    } else if (partType === TRIANGLE_FAN) {
      for (let i = start + 2; i < end; i++) triangle(start, i - 1, i);
    } else if (partType === TRIANGLES) {
      if ((end - start) % 3 !== 0) throw new Error(`multipatch part ${part} is a list of triangles with ${end - start} points`);
      for (let i = start; i < end; i += 3) triangle(i, i + 1, i + 2);
    } else if (partType >= FIRST_RING && partType <= LAST_RING) {
      skippedRings++;
    } else {
      throw new Error(`multipatch part ${part} has unknown part type ${partType}`);
    }
  }
  return { mesh: buildMesh(xyz, corners.slice(0, n)), skippedRings };
}

export function readMultiPatch(bytes: Uint8Array): MultiPatchFile {
  const { shapeType, fileLength } = wholeFile(bytes);
  if (shapeType !== MULTIPATCH) throw new Error(`not a multipatch shapefile: shape type ${shapeType}`);
  let skippedRings = 0;
  const meshes = records(bytes, fileLength).map((content, i) => {
    try {
      const record = parseMultiPatchRecord(content);
      skippedRings += record.skippedRings;
      return record.mesh;
    } catch (error) {
      throw new Error(`record ${i + 1}: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
  return { meshes, skippedRings };
}
