import { fromArrayBuffer } from 'geotiff';
import type { GeoRaster, GeoTransform, RasterCrs } from './raster';

/** Pixels a whole-image read may hold: 4096 × 4096, the size of one texture on most GPUs. */
export const MAX_RASTER_PIXELS = 4096 * 4096;

/** GeoTIFF's code for a user-defined CRS, which carries no EPSG code. */
const USER_DEFINED = 32767;

/**
 * Reads the first image of a GeoTIFF whole. Larger files need tiles and overviews (see
 * docs/data-types.md), so one over `maxPixels` is refused before its pixels are read.
 */
export async function readGeoTiff(data: ArrayBuffer, opts: { maxPixels?: number; signal?: AbortSignal } = {}): Promise<GeoRaster> {
  const image = await (await fromArrayBuffer(data, opts.signal)).getImage();
  const width = image.getWidth();
  const height = image.getHeight();
  const maxPixels = opts.maxPixels ?? MAX_RASTER_PIXELS;
  if (width * height > maxPixels) {
    throw new Error(`the image is ${width} × ${height} pixels, more than ${maxPixels} can be shown whole; it needs tiles and overviews`);
  }
  const dir = image.getFileDirectory();
  const affine = dir.getValue('ModelTransformation') as number[] | undefined;
  let transform: GeoTransform;
  if (affine && affine.length >= 8) {
    transform = { x0: affine[3], a: affine[0], b: affine[1], y0: affine[7], d: affine[4], e: affine[5] };
  } else {
    const [x0, y0] = image.getOrigin();
    const [a, e] = image.getResolution();
    transform = { x0, a, b: 0, y0, d: 0, e };
  }
  const read = (await image.readRasters({ interleave: false, signal: opts.signal })) as unknown as ArrayLike<number>[];
  const bands = Array.from({ length: image.getSamplesPerPixel() }, (_, k) => Float32Array.from(read[k]));
  return { width, height, bands, nodata: image.getGDALNoData(), transform, crs: rasterCrs(image.getGeoKeys() ?? {}) };
}

function rasterCrs(keys: Record<string, unknown>): RasterCrs {
  const code = (k: string): number | undefined => {
    const v = keys[k];
    return typeof v === 'number' && v > 0 && v !== USER_DEFINED ? v : undefined;
  };
  // GTModelTypeGeoKey: 1 projected, 2 geographic.
  const epsg = keys.GTModelTypeGeoKey === 2 ? code('GeographicTypeGeoKey') : (code('ProjectedCSTypeGeoKey') ?? code('GeographicTypeGeoKey'));
  return epsg === undefined ? {} : { epsg };
}
