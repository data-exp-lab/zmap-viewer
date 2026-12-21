/**
 * A minimal GeoTIFF writer for synthetic data in WGS84 lon/lat: 8-bit RGB or one band of int16 or
 * float32, either one uncompressed strip or a Cloud-Optimized GeoTIFF (tiles, deflate, overviews). geotiff.js's writer takes seconds
 * for a megapixel image and writes neither tiles nor overviews.
 */
import { deflateSync } from 'node:zlib';

const ASCII = 2;
const SHORT = 3;
const LONG = 4;
const DOUBLE = 12;

export interface RgbGeoTiff {
  width: number;
  height: number;
  /** Pixel-interleaved RGB, top row first. */
  rgb: Uint8Array;
  /** Degrees per pixel. */
  resolution: number;
  /** Outer corner of the top-left pixel, degrees. */
  west: number;
  north: number;
}

/**
 * One band: int16 or float32 samples, top row first, `nodata` where empty. In WGS84 lon/lat, or
 * with `epsg` in that projected CRS (then `resolution`, `west` and `north` are in its units), and
 * optionally a vertical unit code (9001 metre, 9002 foot).
 */
export interface BandGeoTiff {
  width: number;
  height: number;
  values: Int16Array | Float32Array;
  nodata?: number;
  resolution: number;
  west: number;
  north: number;
  epsg?: number;
  verticalUnit?: number;
}

type Entry = { tag: number; type: number; values: number[] };

interface Ifd {
  entries: Entry[];
  /** The image's blocks (strips or tiles), whose offsets go in `offsetsTag`. */
  blocks: Uint8Array[];
  offsetsTag: number;
}

function geoEntries(t: Pick<BandGeoTiff, 'resolution' | 'west' | 'north' | 'epsg' | 'verticalUnit'>): Entry[] {
  // GeoKeyDirectory: version 1.1.0, then keys in order: model type (1 projected, 2 geographic),
  // raster pixel-is-area, the CRS (ProjectedCSType or GeographicType) and the vertical unit.
  const keys =
    t.epsg !== undefined ? [1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, t.epsg] : [1024, 0, 1, 2, 1025, 0, 1, 1, 2048, 0, 1, 4326];
  if (t.verticalUnit !== undefined) keys.push(4099, 0, 1, t.verticalUnit);
  const geoKeys = [1, 1, 0, keys.length / 4, ...keys];
  return [
    { tag: 33550, type: DOUBLE, values: [t.resolution, t.resolution, 0] },
    { tag: 33922, type: DOUBLE, values: [0, 0, 0, t.west, t.north, 0] },
    { tag: 34735, type: SHORT, values: geoKeys },
  ];
}

const entrySize = (e: Entry): number => e.values.length * (e.type === DOUBLE ? 8 : e.type === LONG ? 4 : e.type === ASCII ? 1 : 2);

/**
 * Writes the IFDs first, each followed by its out-of-line values, then the blocks, the smallest
 * overview's first: the order a COG reader expects.
 */
function writeTiff(ifds: Ifd[]): Uint8Array {
  for (const ifd of ifds) {
    ifd.entries.push({ tag: ifd.offsetsTag, type: LONG, values: ifd.blocks.map(() => 0) });
    ifd.entries.sort((a, b) => a.tag - b.tag);
  }
  let pos = 8;
  const starts: number[] = [];
  const extras: number[][] = [];
  for (const ifd of ifds) {
    starts.push(pos);
    pos += 2 + ifd.entries.length * 12 + 4;
    extras.push(
      ifd.entries.map((e) => {
        if (entrySize(e) <= 4) return -1;
        const at = pos;
        pos += entrySize(e) + (entrySize(e) % 2);
        return at;
      }),
    );
  }
  for (let i = ifds.length - 1; i >= 0; i--) {
    const offsets = ifds[i].entries.find((e) => e.tag === ifds[i].offsetsTag)!;
    ifds[i].blocks.forEach((b, k) => {
      offsets.values[k] = pos;
      pos += b.length;
    });
  }

  const out = new Uint8Array(pos);
  const view = new DataView(out.buffer);
  out.set([0x49, 0x49], 0);
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true);
  const put = (at: number, type: number, values: number[]): void => {
    values.forEach((v, k) => {
      if (type === DOUBLE) view.setFloat64(at + 8 * k, v, true);
      else if (type === LONG) view.setUint32(at + 4 * k, v, true);
      else if (type === ASCII) view.setUint8(at + k, v);
      else view.setUint16(at + 2 * k, v, true);
    });
  };
  ifds.forEach((ifd, i) => {
    const start = starts[i];
    view.setUint16(start, ifd.entries.length, true);
    ifd.entries.forEach((e, k) => {
      const at = start + 2 + k * 12;
      view.setUint16(at, e.tag, true);
      view.setUint16(at + 2, e.type, true);
      view.setUint32(at + 4, e.values.length, true);
      if (extras[i][k] < 0) put(at + 8, e.type, e.values);
      else {
        view.setUint32(at + 8, extras[i][k], true);
        put(extras[i][k], e.type, e.values);
      }
    });
    view.setUint32(start + 2 + ifd.entries.length * 12, starts[i + 1] ?? 0, true);
    const offsets = ifd.entries.find((e) => e.tag === ifd.offsetsTag)!.values;
    ifd.blocks.forEach((b, k) => out.set(b, offsets[k]));
  });
  return out;
}

const rgbEntries = (width: number, height: number): Entry[] => [
  { tag: 256, type: LONG, values: [width] },
  { tag: 257, type: LONG, values: [height] },
  { tag: 258, type: SHORT, values: [8, 8, 8] },
  { tag: 262, type: SHORT, values: [2] },
  { tag: 277, type: SHORT, values: [3] },
  { tag: 284, type: SHORT, values: [1] },
];

/** One uncompressed strip. */
export function writeRgbGeoTiff(t: RgbGeoTiff): Uint8Array {
  if (t.rgb.length !== t.width * t.height * 3) throw new Error('rgb must hold width × height × 3 bytes');
  const entries = [
    ...rgbEntries(t.width, t.height),
    { tag: 259, type: SHORT, values: [1] },
    { tag: 278, type: LONG, values: [t.height] },
    { tag: 279, type: LONG, values: [t.rgb.length] },
    ...geoEntries(t),
  ];
  return writeTiff([{ entries, blocks: [t.rgb], offsetsTag: 273 }]);
}

/** Half the size, each pixel the mean of up to 2 × 2. */
export function halve(rgb: Uint8Array, width: number, height: number): { rgb: Uint8Array; width: number; height: number } {
  const w = Math.ceil(width / 2);
  const h = Math.ceil(height / 2);
  const out = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (2 * x + 1 < width && 2 * y + 1 < height) {
        const a = (2 * y * width + 2 * x) * 3;
        const b = a + width * 3;
        const o = (y * w + x) * 3;
        for (let c = 0; c < 3; c++) out[o + c] = (rgb[a + c] + rgb[a + 3 + c] + rgb[b + c] + rgb[b + 3 + c] + 2) >> 2;
        continue;
      }
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        let n = 0;
        for (let dy = 0; dy < 2; dy++) {
          for (let dx = 0; dx < 2; dx++) {
            const sx = 2 * x + dx;
            const sy = 2 * y + dy;
            if (sx < width && sy < height) {
              sum += rgb[(sy * width + sx) * 3 + c];
              n++;
            }
          }
        }
        out[(y * w + x) * 3 + c] = Math.round(sum / n);
      }
    }
  }
  return { rgb: out, width: w, height: h };
}

/** Tiles of `tile` × `tile` pixels (edge tiles padded), horizontal differencing, deflate. */
function tiles(rgb: Uint8Array, width: number, height: number, tile: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  const buf = new Uint8Array(tile * tile * 3);
  for (let ty = 0; ty < Math.ceil(height / tile); ty++) {
    for (let tx = 0; tx < Math.ceil(width / tile); tx++) {
      buf.fill(0);
      for (let y = 0; y < tile && ty * tile + y < height; y++) {
        const x0 = tx * tile;
        const n = Math.min(tile, width - x0);
        buf.set(rgb.subarray(((ty * tile + y) * width + x0) * 3, ((ty * tile + y) * width + x0 + n) * 3), y * tile * 3);
      }
      // Predictor 2: each sample minus the same sample of the pixel to its left, per row.
      for (let y = 0; y < tile; y++) {
        for (let i = tile * 3 - 1; i >= 3; i--) buf[y * tile * 3 + i] -= buf[y * tile * 3 + i - 3];
      }
      out.push(deflateSync(buf, { level: 1 }));
    }
  }
  return out;
}

/** A Cloud-Optimized GeoTIFF: tiles, deflate with a horizontal predictor, and 2× overviews down to one tile. */
export function writeRgbCog(t: RgbGeoTiff, tile = 256): Uint8Array {
  if (t.rgb.length !== t.width * t.height * 3) throw new Error('rgb must hold width × height × 3 bytes');
  const ifds: Ifd[] = [];
  let level = { rgb: t.rgb, width: t.width, height: t.height };
  for (let k = 0; ; k++) {
    const entries: Entry[] = [
      { tag: 254, type: LONG, values: [k === 0 ? 0 : 1] },
      ...rgbEntries(level.width, level.height),
      { tag: 259, type: SHORT, values: [8] },
      { tag: 317, type: SHORT, values: [2] },
      { tag: 322, type: SHORT, values: [tile] },
      { tag: 323, type: SHORT, values: [tile] },
    ];
    const blocks = tiles(level.rgb, level.width, level.height, tile);
    entries.push({ tag: 325, type: LONG, values: blocks.map((b) => b.length) });
    if (k === 0) entries.push(...geoEntries(t));
    ifds.push({ entries, blocks, offsetsTag: 324 });
    if (level.width <= tile && level.height <= tile) break;
    level = halve(level.rgb, level.width, level.height);
  }
  return writeTiff(ifds);
}

const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0)).concat(0);

function bandEntries(t: BandGeoTiff, width: number, height: number): Entry[] {
  const float = t.values instanceof Float32Array;
  const entries: Entry[] = [
    { tag: 256, type: LONG, values: [width] },
    { tag: 257, type: LONG, values: [height] },
    { tag: 258, type: SHORT, values: [float ? 32 : 16] },
    { tag: 262, type: SHORT, values: [1] },
    { tag: 277, type: SHORT, values: [1] },
    { tag: 284, type: SHORT, values: [1] },
    // SampleFormat: 2 signed integer, 3 floating point.
    { tag: 339, type: SHORT, values: [float ? 3 : 2] },
  ];
  // GDAL_NODATA, as text.
  if (t.nodata !== undefined) entries.push({ tag: 42113, type: ASCII, values: ascii(String(t.nodata)) });
  return entries;
}

const bytesOf = (a: Int16Array | Float32Array): Uint8Array => new Uint8Array(a.buffer.slice(a.byteOffset, a.byteOffset + a.byteLength));

/** One band in one uncompressed strip. */
export function writeBandGeoTiff(t: BandGeoTiff): Uint8Array {
  if (t.values.length !== t.width * t.height) throw new Error('values must hold width × height samples');
  const data = bytesOf(t.values);
  const entries = [
    ...bandEntries(t, t.width, t.height),
    { tag: 259, type: SHORT, values: [1] },
    { tag: 278, type: LONG, values: [t.height] },
    { tag: 279, type: LONG, values: [data.length] },
    ...geoEntries(t),
  ];
  return writeTiff([{ entries, blocks: [data], offsetsTag: 273 }]);
}

/** Half the size, each sample the mean of the up to 2 × 2 that are not nodata (nodata if none are). */
export function halveBand<T extends Int16Array | Float32Array>(values: T, width: number, height: number, nodata?: number): { values: T; width: number; height: number } {
  const w = Math.ceil(width / 2);
  const h = Math.ceil(height / 2);
  const out = new (values.constructor as new (n: number) => T)(w * h);
  const round = values instanceof Int16Array;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let n = 0;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const sx = 2 * x + dx;
          const sy = 2 * y + dy;
          if (sx >= width || sy >= height) continue;
          const v = values[sy * width + sx];
          if (v === nodata || Number.isNaN(v)) continue;
          sum += v;
          n++;
        }
      }
      out[y * w + x] = n === 0 ? (nodata ?? NaN) : round ? Math.round(sum / n) : sum / n;
    }
  }
  return { values: out, width: w, height: h };
}

/** Tiles of one band, edge tiles padded with nodata; int16 with a horizontal predictor; deflate. */
function bandTiles(values: Int16Array | Float32Array, width: number, height: number, tile: number, nodata: number | undefined): Uint8Array[] {
  const out: Uint8Array[] = [];
  const int = values instanceof Int16Array;
  const buf = int ? new Int16Array(tile * tile) : new Float32Array(tile * tile);
  for (let ty = 0; ty < Math.ceil(height / tile); ty++) {
    for (let tx = 0; tx < Math.ceil(width / tile); tx++) {
      buf.fill(nodata ?? 0);
      for (let y = 0; y < tile && ty * tile + y < height; y++) {
        const x0 = tx * tile;
        const n = Math.min(tile, width - x0);
        buf.set(values.subarray((ty * tile + y) * width + x0, (ty * tile + y) * width + x0 + n), y * tile);
      }
      if (int) {
        for (let y = 0; y < tile; y++) for (let i = tile - 1; i >= 1; i--) buf[y * tile + i] -= buf[y * tile + i - 1];
      }
      out.push(deflateSync(bytesOf(buf), { level: 1 }));
    }
  }
  return out;
}

/** One band as a Cloud-Optimized GeoTIFF: tiles, deflate, and 2× overviews down to one tile. */
export function writeBandCog(t: BandGeoTiff, tile = 256): Uint8Array {
  if (t.values.length !== t.width * t.height) throw new Error('values must hold width × height samples');
  const ifds: Ifd[] = [];
  let level: { values: Int16Array | Float32Array; width: number; height: number } = t;
  for (let k = 0; ; k++) {
    const entries: Entry[] = [
      { tag: 254, type: LONG, values: [k === 0 ? 0 : 1] },
      ...bandEntries(t, level.width, level.height),
      { tag: 259, type: SHORT, values: [8] },
      { tag: 317, type: SHORT, values: [t.values instanceof Int16Array ? 2 : 1] },
      { tag: 322, type: SHORT, values: [tile] },
      { tag: 323, type: SHORT, values: [tile] },
    ];
    const blocks = bandTiles(level.values, level.width, level.height, tile, t.nodata);
    entries.push({ tag: 325, type: LONG, values: blocks.map((b) => b.length) });
    if (k === 0) entries.push(...geoEntries(t));
    ifds.push({ entries, blocks, offsetsTag: 324 });
    if (level.width <= tile && level.height <= tile) break;
    level = halveBand(level.values, level.width, level.height, t.nodata);
  }
  return writeTiff(ifds);
}
