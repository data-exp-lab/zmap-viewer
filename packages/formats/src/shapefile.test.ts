import { describe, expect, it } from 'vitest';
import { parseMultiPatchRecord, readMultiPatch, readPoints, readShpHeader, readShx, type TriangleMesh } from './shapefile.ts';

type Xyz = [number, number, number];
/** A record's content; null is a null shape. */
type Content = Uint8Array | null;

function bytesOf(length: number, fill: (v: DataView) => void): Uint8Array {
  const out = new Uint8Array(length);
  fill(new DataView(out.buffer));
  return out;
}

function header(view: DataView, length: number, shapeType: number): void {
  view.setInt32(0, 9994);
  view.setInt32(24, length / 2);
  view.setInt32(28, 1000, true);
  view.setInt32(32, shapeType, true);
  [1, 2, 3, 4].forEach((v, i) => view.setFloat64(36 + 8 * i, v, true));
  view.setFloat64(68, 5, true);
  view.setFloat64(76, 6, true);
}

const NULL_CONTENT = bytesOf(4, () => {});

function shapefile(shapeType: number, contents: Content[]): { shp: Uint8Array; shx: Uint8Array } {
  const all = contents.map((c) => c ?? NULL_CONTENT);
  const length = 100 + all.reduce((n, c) => n + 8 + c.length, 0);
  const offsets: number[] = [];
  const shp = bytesOf(length, (view) => {
    header(view, length, shapeType);
    let at = 100;
    all.forEach((c, i) => {
      offsets.push(at);
      view.setInt32(at, i + 1);
      view.setInt32(at + 4, c.length / 2);
      new Uint8Array(view.buffer).set(c, at + 8);
      at += 8 + c.length;
    });
  });
  const shx = bytesOf(100 + 8 * all.length, (view) => {
    header(view, 100 + 8 * all.length, shapeType);
    all.forEach((c, i) => {
      view.setInt32(100 + 8 * i, offsets[i] / 2);
      view.setInt32(104 + 8 * i, c.length / 2);
    });
  });
  return { shp, shx };
}

/** Point, PointZ (with M) or PointM content. */
function point(type: 1 | 11 | 21, [x, y, z]: Xyz): Uint8Array {
  return bytesOf(type === 1 ? 20 : type === 21 ? 28 : 36, (v) => {
    v.setInt32(0, type, true);
    v.setFloat64(4, x, true);
    v.setFloat64(12, y, true);
    if (type === 11) v.setFloat64(20, z, true);
    if (type === 21) v.setFloat64(20, 99, true);
  });
}

function multipatch(parts: { type: number; points: Xyz[] }[]): Uint8Array {
  const points = parts.flatMap((p) => p.points);
  const xyAt = 44 + 8 * parts.length;
  const zAt = xyAt + 16 * points.length + 16;
  return bytesOf(zAt + 8 * points.length, (v) => {
    v.setInt32(0, 31, true);
    v.setInt32(36, parts.length, true);
    v.setInt32(40, points.length, true);
    let start = 0;
    parts.forEach((part, i) => {
      v.setInt32(44 + 4 * i, start, true);
      v.setInt32(44 + 4 * parts.length + 4 * i, part.type, true);
      start += part.points.length;
    });
    points.forEach(([x, y, z], i) => {
      v.setFloat64(xyAt + 16 * i, x, true);
      v.setFloat64(xyAt + 16 * i + 8, y, true);
      v.setFloat64(zAt + 8 * i, z, true);
    });
  });
}

/** Each triangle as its corners in absolute coordinates, sorted: winding does not matter. */
function triangles(mesh: TriangleMesh): string[] {
  const corner = (v: number) => [0, 1, 2].map((c) => mesh.origin[c] + mesh.positions[3 * v + c]).join(',');
  const out: string[] = [];
  for (let k = 0; k < mesh.indices.length; k += 3) out.push([0, 1, 2].map((j) => corner(mesh.indices[k + j])).sort().join(' '));
  return out.sort();
}
const expected = (...tris: Xyz[][]): string[] => tris.map((t) => t.map((p) => p.join(',')).sort().join(' ')).sort();

const A: Xyz = [0, 0, 0];
const B: Xyz = [2, 0, 0];
const C: Xyz = [0, 2, 0];
const D: Xyz = [2, 2, 2];
const E: Xyz = [4, 4, 4];

const patched = (bytes: Uint8Array, at: number, value: number, little = false): Uint8Array => {
  const out = bytes.slice();
  new DataView(out.buffer).setInt32(at, value, little);
  return out;
};

describe('readShpHeader', () => {
  it('reads the shape type and box from the first 100 bytes', () => {
    const { shp } = shapefile(11, [point(11, [1, 2, 3])]);
    expect(readShpHeader(shp.subarray(0, 100))).toEqual({ shapeType: 11, box: { min: [1, 2, 5], max: [3, 4, 6] } });
  });

  it('rejects a short file and a wrong file code', () => {
    const { shp } = shapefile(1, []);
    expect(() => readShpHeader(shp.subarray(0, 99))).toThrow(/truncated/);
    expect(() => readShpHeader(patched(shp, 0, 1234))).toThrow(/file code 1234/);
  });
});

describe('readPoints', () => {
  const at: Xyz = [3_012_345.678, 1_876_543.211, -12_345.009];

  it.each([1, 11, 21] as const)('reads type %i with null shapes and large coordinates', (type) => {
    const { shp } = shapefile(type, [point(type, at), null, point(type, [1, 2, 3])]);
    const { x, y, z } = readPoints(shp);
    expect(x).toHaveLength(3);
    expect(x[0]).toBeCloseTo(at[0], 2);
    expect(y[0]).toBeCloseTo(at[1], 2);
    expect([x[1], y[1], z[1]]).toEqual([NaN, NaN, NaN]);
    expect([x[2], y[2]]).toEqual([1, 2]);
    if (type === 11) expect(z[0]).toBeCloseTo(at[2], 2);
    else expect(z[0]).toBeNaN();
  });

  it('rejects other shape types and mismatched records', () => {
    expect(() => readPoints(shapefile(31, []).shp)).toThrow(/not a point shapefile/);
    expect(() => readPoints(shapefile(1, [point(11, at)]).shp)).toThrow(/record 1 has shape type 11/);
  });

  it('rejects truncated files and impossible lengths', () => {
    const { shp } = shapefile(1, [point(1, at)]);
    expect(() => readPoints(shp.subarray(0, shp.length - 1))).toThrow(/truncated/);
    expect(() => readPoints(patched(shp, 24, 10))).toThrow(/impossible length/);
    expect(() => readPoints(patched(shp, 24, 52))).toThrow(/truncated/);
    expect(() => readPoints(patched(shp, 104, 1000))).toThrow(/impossible length/);
    expect(() => readPoints(patched(shp, 104, -1))).toThrow(/impossible length/);
    expect(() => readPoints(shapefile(1, [point(1, at).subarray(0, 12)]).shp)).toThrow(/too short/);
  });
});

describe('multipatch', () => {
  it('triangulates strips', () => {
    const { mesh } = parseMultiPatchRecord(multipatch([{ type: 0, points: [A, B, C, D, E] }]));
    expect(triangles(mesh)).toEqual(expected([A, B, C], [B, C, D], [C, D, E]));
  });

  it('triangulates fans', () => {
    const { mesh } = parseMultiPatchRecord(multipatch([{ type: 1, points: [A, B, C, D, E] }]));
    expect(triangles(mesh)).toEqual(expected([A, B, C], [A, C, D], [A, D, E]));
  });

  it('reads plain triangles and mixed parts, merging shared vertices', () => {
    const { mesh } = parseMultiPatchRecord(
      multipatch([
        { type: 6, points: [A, B, C, B, C, D] },
        { type: 0, points: [C, D, E] },
        { type: 1, points: [A, B, E] },
      ]),
    );
    expect(triangles(mesh)).toEqual(expected([A, B, C], [B, C, D], [C, D, E], [A, B, E]));
    expect(mesh.positions).toHaveLength(5 * 3);
  });

  it('reads one part per triangle', () => {
    const n = 20_000;
    const parts = Array.from({ length: n }, (_, i) => ({
      type: 6,
      points: [
        [i, 0, 0],
        [i + 1, 0, 0],
        [i, 1, 0],
      ] as Xyz[],
    }));
    const { mesh } = parseMultiPatchRecord(multipatch(parts));
    expect(mesh.indices).toHaveLength(3 * n);
    expect(mesh.positions).toHaveLength(3 * (2 * n + 1));
  });

  it('keeps large coordinates to better than 0.01 ft', () => {
    const points: Xyz[] = [
      [3_000_000.11, 1_800_000.22, -5000.33],
      [3_005_000.44, 1_800_000.55, -5100.66],
      [3_000_000.77, 1_805_000.88, -5200.99],
    ];
    const { mesh } = parseMultiPatchRecord(multipatch([{ type: 6, points }]));
    for (let v = 0; v < 3; v++) {
      for (let c = 0; c < 3; c++) expect(mesh.origin[c] + mesh.positions[3 * v + c]).toBeCloseTo(points[v][c], 2);
    }
  });

  it('drops triangles that repeat a vertex, and the vertices only they used', () => {
    const { mesh } = parseMultiPatchRecord(multipatch([{ type: 6, points: [A, B, C, E, E, D, [-0, 0, 0], A, B] }]));
    expect(triangles(mesh)).toEqual(expected([A, B, C]));
    expect(mesh.positions).toHaveLength(9);
  });

  it('skips and counts ring parts', () => {
    const content = multipatch([2, 3, 4, 5].map((type) => ({ type, points: [D, E, A] })).concat({ type: 6, points: [A, B, C] }));
    const record = parseMultiPatchRecord(content);
    expect(record.skippedRings).toBe(4);
    expect(triangles(record.mesh)).toEqual(expected([A, B, C]));
    expect(readMultiPatch(shapefile(31, [content, content]).shp).skippedRings).toBe(8);
  });

  it('reads records through .shx offsets as it reads the whole file', () => {
    const contents = [multipatch([{ type: 6, points: [A, B, C] }]), null, multipatch([{ type: 0, points: [B, C, D, E] }])];
    const { shp, shx } = shapefile(31, contents);
    const { offsets, lengths } = readShx(shx);
    const single = Array.from(offsets, (offset, i) => parseMultiPatchRecord(shp.subarray(offset + 8, offset + 8 + lengths[i])).mesh);
    expect(single).toEqual(readMultiPatch(shp).meshes);
    expect(single[1].indices).toHaveLength(0);
    expect(triangles(single[2])).toEqual(expected([B, C, D], [C, D, E]));
  });

  it('rejects impossible counts, bounds and types', () => {
    const content = multipatch([{ type: 6, points: [A, B, C] }]);
    for (const [at, value] of [[36, -1], [36, 0x7fffffff], [40, -1], [40, 0x7fffffff], [40, 4]]) {
      expect(() => parseMultiPatchRecord(patched(content, at, value, true))).toThrow(/impossible counts/);
    }
    expect(() => parseMultiPatchRecord(patched(content, 44, 4, true))).toThrow(/impossible bounds/);
    expect(() => parseMultiPatchRecord(patched(content, 48, 9, true))).toThrow(/unknown part type/);
    expect(() => parseMultiPatchRecord(patched(content, 40, 2, true))).toThrow(/list of triangles with 2/);
    expect(() => parseMultiPatchRecord(patched(content, 0, 5, true))).toThrow(/shape type 5/);
    expect(() => parseMultiPatchRecord(content.subarray(0, 20))).toThrow(/truncated/);
    expect(() => parseMultiPatchRecord(content.subarray(0, content.length - 1))).toThrow(/impossible counts/);
    expect(() => parseMultiPatchRecord(multipatch([{ type: 6, points: [A, B, [NaN, 0, 0]] }]))).toThrow(/not a number/);
    expect(() => readMultiPatch(shapefile(31, [patched(content, 40, -1, true)]).shp)).toThrow(/record 1: .*impossible/);
    expect(() => readMultiPatch(shapefile(1, []).shp)).toThrow(/not a multipatch/);
  });

  it('rejects a damaged .shx', () => {
    const { shx } = shapefile(31, [null]);
    expect(() => readShx(shx.subarray(0, shx.length - 1))).toThrow(/truncated/);
    expect(() => readShx(patched(shx, 24, 52))).toThrow(/whole number/);
    expect(() => readShx(patched(shx, 100, 3))).toThrow(/impossible/);
    expect(() => readShx(patched(shx, 104, -1))).toThrow(/impossible/);
  });
});
