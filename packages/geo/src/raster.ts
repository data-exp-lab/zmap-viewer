/**
 * A geo-registered raster: what a GeoTIFF (or another image format with georeferencing) reads into,
 * before it becomes a height field (a RegularGrid) or an image draped on a surface. `readGeoTiff`
 * (geotiff.ts) reads one; see docs/data-types.md.
 */
import type { RegularGrid } from '@data-exp-lab/formats';
import { normalizeWkt, type SceneTransform } from './crs.ts';

/**
 * Pixel to CRS, as GDAL's geotransform: the corner of pixel (col, row) is at
 * x = x0 + col * a + row * b, y = y0 + col * d + row * e. North-up rasters have b = d = 0 and e < 0.
 */
export interface GeoTransform {
  x0: number;
  a: number;
  b: number;
  y0: number;
  d: number;
  e: number;
}

/** The raster's own CRS, as the file gives it. */
export interface RasterCrs {
  epsg?: number;
  wkt?: string;
}

export interface GeoRaster {
  width: number;
  height: number;
  /** One array per band, row-major from the top row (row 0 at y0), width * height each. */
  bands: Float32Array[];
  /** Pixels with this value are empty; NaN pixels always are. */
  nodata: number | null;
  transform: GeoTransform;
  crs: RasterCrs;
}

/** CRS coordinates of a pixel's center. */
export function pixelCenter(t: GeoTransform, col: number, row: number): [number, number] {
  const c = col + 0.5;
  const r = row + 0.5;
  return [t.x0 + c * t.a + r * t.b, t.y0 + c * t.d + r * t.e];
}

/** Fractional pixel coordinates (col, row) of a CRS point: pixel (c, r) spans [c, c + 1) x [r, r + 1). */
export function crsToPixel(t: GeoTransform, x: number, y: number): [number, number] {
  const det = t.a * t.e - t.b * t.d;
  if (det === 0) throw new Error('geotransform is not invertible');
  const px = x - t.x0;
  const py = y - t.y0;
  return [(t.e * px - t.b * py) / det, (-t.d * px + t.a * py) / det];
}

/** The four outer corners, clockwise from the top-left pixel's corner. */
export function rasterCorners(r: Pick<GeoRaster, 'width' | 'height' | 'transform'>): [number, number][] {
  const t = r.transform;
  const at = (c: number, w: number): [number, number] => [t.x0 + c * t.a + w * t.b, t.y0 + c * t.d + w * t.e];
  return [at(0, 0), at(r.width, 0), at(r.width, r.height), at(0, r.height)];
}

export function isNorthUp(t: GeoTransform): boolean {
  return t.b === 0 && t.d === 0 && t.a > 0 && t.e < 0;
}

/**
 * One band as a height field, nodes at pixel centers. Only for a north-up raster already in the
 * scene's CRS; the caller checks the CRS. Others need resampling (see docs/data-types.md).
 */
export function rasterToGrid(r: GeoRaster, band = 0): RegularGrid {
  if (!isNorthUp(r.transform)) throw new Error('raster is rotated or not north-up: it needs resampling');
  const src = r.bands[band];
  if (!src || src.length !== r.width * r.height) throw new Error(`raster has no band ${band} of ${r.width} x ${r.height}`);
  const { width: nx, height: ny } = r;
  const values = new Float32Array(nx * ny);
  for (let row = 0; row < ny; row++) {
    const j = ny - 1 - row;
    for (let col = 0; col < nx; col++) {
      const v = src[row * nx + col];
      values[j * nx + col] = r.nodata !== null && v === r.nodata ? NaN : v;
    }
  }
  const [xmin, ymin] = pixelCenter(r.transform, 0, ny - 1);
  return { nx, ny, xmin, ymin, dx: r.transform.a, dy: -r.transform.e, values };
}

/** Maps scene x/y, in place, to a raster's CRS: x/y in its units, or lon/lat for a geographic one. */
export type ToRasterCrs = (xs: Float64Array, ys: Float64Array) => void;

/**
 * How to take scene coordinates into a raster's CRS. Known: WGS84 and NAD83 lon/lat (NAD83 is
 * taken as WGS84, about a metre off), Web Mercator, and the scene's own CRS given as the same WKT.
 * Others would need their proj4 definitions; they are refused for now.
 */
export function sceneToRasterCrs(crs: RasterCrs, transform: Pick<SceneTransform, 'sceneToLonLatBatch' | 'fromSceneBatch' | 'definition'>): ToRasterCrs {
  switch (crs.epsg) {
    case 4326:
    case 4269:
      return (xs, ys) => transform.sceneToLonLatBatch(xs, ys);
    case 3857:
    case 900913:
      return (xs, ys) => transform.fromSceneBatch(xs, ys);
  }
  if (crs.epsg === undefined && crs.wkt && normalizeWkt(crs.wkt) === normalizeWkt(transform.definition.prjText)) return () => {};
  const name = crs.epsg !== undefined ? `EPSG:${crs.epsg}` : crs.wkt ? 'its WKT' : 'no CRS';
  throw new Error(`the image's CRS (${name}) is not supported yet: use WGS84 lon/lat, Web Mercator, or the scene's CRS`);
}
