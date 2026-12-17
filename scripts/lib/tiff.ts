/**
 * A minimal GeoTIFF writer for synthetic data: 8-bit RGB, uncompressed, one strip, in WGS84
 * lon/lat. geotiff.js's writer takes seconds for a megapixel image; this is direct.
 */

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

export function writeRgbGeoTiff(t: RgbGeoTiff): Uint8Array {
  if (t.rgb.length !== t.width * t.height * 3) throw new Error('rgb must hold width × height × 3 bytes');
  // GeoKeyDirectory: version 1.1.0, 3 keys: model type geographic, raster pixel-is-area, EPSG:4326.
  const geoKeys = [1, 1, 0, 3, 1024, 0, 1, 2, 1025, 0, 1, 1, 2048, 0, 1, 4326];
  type Entry = { tag: number; type: number; values: number[] };
  const entries: Entry[] = [
    { tag: 256, type: LONG, values: [t.width] },
    { tag: 257, type: LONG, values: [t.height] },
    { tag: 258, type: SHORT, values: [8, 8, 8] },
    { tag: 259, type: SHORT, values: [1] },
    { tag: 262, type: SHORT, values: [2] },
    { tag: 273, type: LONG, values: [0] },
    { tag: 277, type: SHORT, values: [3] },
    { tag: 278, type: LONG, values: [t.height] },
    { tag: 279, type: LONG, values: [t.rgb.length] },
    { tag: 284, type: SHORT, values: [1] },
    { tag: 33550, type: DOUBLE, values: [t.resolution, t.resolution, 0] },
    { tag: 33922, type: DOUBLE, values: [0, 0, 0, t.west, t.north, 0] },
    { tag: 34735, type: SHORT, values: geoKeys },
  ];
  const size = (e: Entry): number => e.values.length * (e.type === DOUBLE ? 8 : e.type === LONG ? 4 : 2);

  const ifdSize = 2 + entries.length * 12 + 4;
  let extra = 8 + ifdSize;
  const offsets = entries.map((e) => {
    if (size(e) <= 4) return -1;
    const at = extra;
    extra += size(e) + (size(e) % 2);
    return at;
  });
  const dataOffset = extra;
  entries[5].values[0] = dataOffset;

  const out = new Uint8Array(dataOffset + t.rgb.length);
  const view = new DataView(out.buffer);
  out.set([0x49, 0x49], 0);
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true);
  view.setUint16(8, entries.length, true);
  const put = (at: number, type: number, values: number[]): void => {
    values.forEach((v, k) => {
      if (type === DOUBLE) view.setFloat64(at + 8 * k, v, true);
      else if (type === LONG) view.setUint32(at + 4 * k, v, true);
      else view.setUint16(at + 2 * k, v, true);
    });
  };
  entries.forEach((e, k) => {
    const at = 10 + k * 12;
    view.setUint16(at, e.tag, true);
    view.setUint16(at + 2, e.type, true);
    view.setUint32(at + 4, e.values.length, true);
    if (offsets[k] < 0) put(at + 8, e.type, e.values);
    else {
      view.setUint32(at + 8, offsets[k], true);
      put(offsets[k], e.type, e.values);
    }
  });
  view.setUint32(10 + entries.length * 12, 0, true);
  out.set(t.rgb, dataOffset);
  return out;
}
