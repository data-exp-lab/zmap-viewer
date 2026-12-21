/** Builds multipatch shapefile and dBASE bytes for tests. */
export type Xyz = [number, number, number];

export interface Part {
  /** 0 strip, 1 fan, 2–5 rings, 6 triangles. */
  type: number;
  points: Xyz[];
}

/** A type 31 shapefile; null is a null shape. */
export function multipatchShp(records: (Part[] | null)[]): Uint8Array {
  const sizes = records.map((parts) => {
    if (parts === null) return 4;
    const points = parts.reduce((n, p) => n + p.points.length, 0);
    return 44 + 8 * parts.length + 24 * points + 16;
  });
  const length = 100 + sizes.reduce((n, s) => n + 8 + s, 0);
  const out = new Uint8Array(length);
  const view = new DataView(out.buffer);
  view.setInt32(0, 9994);
  view.setInt32(24, length / 2);
  view.setInt32(28, 1000, true);
  view.setInt32(32, 31, true);
  const all = records.flatMap((parts) => parts ?? []).flatMap((p) => p.points);
  const span = (axis: number) => (all.length ? [Math.min(...all.map((p) => p[axis])), Math.max(...all.map((p) => p[axis]))] : [0, 0]);
  const [x, y, z] = [span(0), span(1), span(2)];
  [x[0], y[0], x[1], y[1], z[0], z[1]].forEach((v, i) => view.setFloat64(36 + 8 * i, v, true));

  let at = 100;
  records.forEach((parts, i) => {
    view.setInt32(at, i + 1);
    view.setInt32(at + 4, sizes[i] / 2);
    const c = at + 8;
    at += 8 + sizes[i];
    if (parts === null) return;
    const points = parts.flatMap((p) => p.points);
    const xyAt = c + 44 + 8 * parts.length;
    const zAt = xyAt + 16 * points.length + 16;
    view.setInt32(c, 31, true);
    view.setInt32(c + 36, parts.length, true);
    view.setInt32(c + 40, points.length, true);
    let start = 0;
    parts.forEach((part, k) => {
      view.setInt32(c + 44 + 4 * k, start, true);
      view.setInt32(c + 44 + 4 * parts.length + 4 * k, part.type, true);
      start += part.points.length;
    });
    points.forEach(([px, py, pz], k) => {
      view.setFloat64(xyAt + 16 * k, px, true);
      view.setFloat64(xyAt + 16 * k + 8, py, true);
      view.setFloat64(zAt + 8 * k, pz, true);
    });
  });
  return out;
}

export type Field = [name: string, type: 'C' | 'N', length: number];

export function dbfBytes(fields: Field[], rows: string[][], deleted: number[] = []): Uint8Array {
  const headerLength = 33 + 32 * fields.length;
  const recordLength = 1 + fields.reduce((n, f) => n + f[2], 0);
  const out = new Uint8Array(headerLength + recordLength * rows.length).fill(0x20);
  out.fill(0, 0, headerLength);
  const view = new DataView(out.buffer);
  out[0] = 3;
  view.setUint32(4, rows.length, true);
  view.setUint16(8, headerLength, true);
  view.setUint16(10, recordLength, true);
  const text = new TextEncoder();
  fields.forEach(([name, type, length], i) => {
    const at = 32 + 32 * i;
    out.set(text.encode(name), at);
    out[at + 11] = type.charCodeAt(0);
    out[at + 16] = length;
  });
  out[headerLength - 1] = 0x0d;
  rows.forEach((row, r) => {
    let at = headerLength + r * recordLength;
    if (deleted.includes(r)) out[at] = 0x2a;
    at++;
    row.forEach((value, i) => {
      out.set(text.encode(value), at);
      at += fields[i][2];
    });
  });
  return out;
}

/** The `.shx` of a `.shp`. */
export function shxBytes(shp: Uint8Array): Uint8Array {
  const view = new DataView(shp.buffer, shp.byteOffset);
  const entries: [number, number][] = [];
  for (let at = 100; at < shp.length; at += 8 + view.getInt32(at + 4) * 2) entries.push([at / 2, view.getInt32(at + 4)]);
  const out = new Uint8Array(100 + 8 * entries.length);
  out.set(shp.subarray(0, 100));
  const to = new DataView(out.buffer);
  to.setInt32(24, out.length / 2);
  entries.forEach(([offset, length], i) => {
    to.setInt32(100 + 8 * i, offset);
    to.setInt32(104 + 8 * i, length);
  });
  return out;
}
