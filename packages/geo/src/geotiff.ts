import { BaseClient, BaseResponse, fromArrayBuffer, fromCustomClient, type GeoTIFF, type GeoTIFFImage } from 'geotiff';
import type { Fetch } from '@data-exp-lab/core';
import type { GeoRaster, GeoTransform, RasterCrs } from './raster.ts';
import type { TileArray, TileLevel, TileSource } from './tiles.ts';

export type { TileArray, TileData, TileLevel, TileSource } from './tiles.ts';

/** Pixels a whole-image read may hold: 4096 × 4096, the size of one texture on most GPUs. */
export const MAX_RASTER_PIXELS = 4096 * 4096;

/** GeoTIFF's code for a user-defined CRS, which carries no EPSG code. */
const USER_DEFINED = 32767;

/** A GeoTIFF as the viewer shows it: small strip images whole, tiled ones by tile. */
export type OpenedImage = { kind: 'whole'; raster: GeoRaster } | { kind: 'tiled'; tiles: TileSource };

/**
 * Reads the first image of a GeoTIFF whole. Larger files need tiles and overviews (see
 * docs/data-types.md), so one over `maxPixels` is refused before its pixels are read.
 */
export async function readGeoTiff(data: ArrayBuffer, opts: { maxPixels?: number; signal?: AbortSignal } = {}): Promise<GeoRaster> {
  return rasterFromImage(await (await fromArrayBuffer(data, opts.signal)).getImage(), opts);
}

/**
 * Opens a GeoTIFF by range requests: only its headers are read here. A tiled image (a
 * Cloud-Optimized GeoTIFF, say) becomes a {@link TileSource}; an image in strips is read whole.
 */
export async function openGeoTiff(url: string, fetchFn: Fetch, opts: { maxPixels?: number; signal?: AbortSignal } = {}): Promise<OpenedImage> {
  const tiff = await fromCustomClient(new FetchClient(url, fetchFn), {}, opts.signal);
  const base = await tiff.getImage(0);
  if (!base.isTiled) return { kind: 'whole', raster: await rasterFromImage(base, opts) };
  return { kind: 'tiled', tiles: await tileSource(tiff, base) };
}

async function tileSource(tiff: GeoTIFF, base: GeoTIFFImage): Promise<TileSource> {
  const bands = base.getSamplesPerPixel();
  // One band (or a value and an alpha) holds values for a colormap, in any sample type; colour
  // images must be 8-bit.
  if (bands > 2) {
    for (let b = 0; b < bands; b++) {
      if (base.getBitsPerSample(b) !== 8 || base.getSampleFormat(b) !== 1) throw new Error('tiled colour images must have 8-bit unsigned samples');
    }
  }
  const count = await tiff.getImageCount();
  const images: GeoTIFFImage[] = [];
  for (let i = 0; i < count; i++) {
    const image = await tiff.getImage(i);
    // A mask (NewSubfileType bit 4) or an image with other bands is not an overview of this one.
    const subfile = Number(image.getFileDirectory().getValue('NewSubfileType') ?? 0);
    if ((subfile & 4) !== 0 || !image.isTiled || image.getSamplesPerPixel() !== bands) continue;
    images.push(image);
  }
  images.sort((a, b) => b.getWidth() - a.getWidth());
  const t = imageTransform(base);
  const levels = images.map((image): TileLevel => {
    const sx = base.getWidth() / image.getWidth();
    const sy = base.getHeight() / image.getHeight();
    return {
      width: image.getWidth(),
      height: image.getHeight(),
      tileWidth: image.getTileWidth(),
      tileHeight: image.getTileHeight(),
      transform: { x0: t.x0, a: t.a * sx, b: t.b * sy, y0: t.y0, d: t.d * sx, e: t.e * sy },
    };
  });
  const nodata = base.getGDALNoData();
  return {
    crs: geoKeysCrs(base.getGeoKeys() ?? {}),
    bands,
    nodata,
    valueRange: bands <= 2 ? await openingRange(base, images[images.length - 1], bands, nodata) : null,
    levels,
    async tile(level, tx, ty, signal) {
      const image = images[level];
      const l = levels[level];
      if (!image || tx < 0 || ty < 0 || tx * l.tileWidth >= l.width || ty * l.tileHeight >= l.height) throw new Error(`no tile ${level}/${tx}/${ty}`);
      const x0 = tx * l.tileWidth;
      const y0 = ty * l.tileHeight;
      const x1 = Math.min(x0 + l.tileWidth, l.width);
      const y1 = Math.min(y0 + l.tileHeight, l.height);
      const data = (await image.readRasters({ window: [x0, y0, x1, y1], interleave: true, signal })) as unknown as TileArray;
      return { width: x1 - x0, height: y1 - y0, data };
    },
  };
}

/**
 * The first band's range: GDAL's statistics if the file has them, otherwise the coarsest overview's
 * values (a tile or a few), which are near enough for a starting colormap range.
 */
async function openingRange(base: GeoTIFFImage, coarsest: GeoTIFFImage, bands: number, nodata: number | null): Promise<[number, number] | null> {
  const meta = await base.getGDALMetadata(0);
  const lo = Number(meta?.STATISTICS_MINIMUM);
  const hi = Number(meta?.STATISTICS_MAXIMUM);
  if (Number.isFinite(lo) && Number.isFinite(hi) && hi >= lo) return [lo, hi];
  const data = (await coarsest.readRasters({ interleave: true })) as unknown as TileArray;
  return valueRange(data, bands, nodata);
}

/** Range of the first of `bands` interleaved bands, skipping nodata, NaN, and pixels whose alpha (a second band) is 0. */
export function valueRange(data: ArrayLike<number>, bands: number, nodata: number | null): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (let p = 0; p < data.length; p += bands) {
    const v = data[p];
    if (v === nodata || Number.isNaN(v) || (bands === 2 && data[p + 1] === 0)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return lo <= hi ? [lo, hi] : null;
}

async function rasterFromImage(image: GeoTIFFImage, opts: { maxPixels?: number; signal?: AbortSignal }): Promise<GeoRaster> {
  const width = image.getWidth();
  const height = image.getHeight();
  const maxPixels = opts.maxPixels ?? MAX_RASTER_PIXELS;
  if (width * height > maxPixels) {
    throw new Error(`the image is ${width} × ${height} pixels, more than ${maxPixels} can be shown whole; it needs tiles and overviews`);
  }
  const read = (await image.readRasters({ interleave: false, signal: opts.signal })) as unknown as ArrayLike<number>[];
  const bands = Array.from({ length: image.getSamplesPerPixel() }, (_, k) => Float32Array.from(read[k]));
  return { width, height, bands, nodata: image.getGDALNoData(), transform: imageTransform(image), crs: geoKeysCrs(image.getGeoKeys() ?? {}) };
}

function imageTransform(image: GeoTIFFImage): GeoTransform {
  const affine = image.getFileDirectory().getValue('ModelTransformation') as number[] | undefined;
  if (affine && affine.length >= 8) return { x0: affine[3], a: affine[0], b: affine[1], y0: affine[7], d: affine[4], e: affine[5] };
  const [x0, y0] = image.getOrigin();
  const [a, e] = image.getResolution();
  return { x0, a, b: 0, y0, d: 0, e };
}

/**
 * A GeoTIFF's CRS from its GeoKeys: the EPSG code of a projected or geographic CRS, or for a
 * user-defined projection the WKT that ArcGIS writes into its citation ("ESRI PE String = ...").
 * A projected model with neither has no CRS here: its geographic base alone would be wrong.
 */
export function geoKeysCrs(keys: Record<string, unknown>): RasterCrs {
  const code = (k: string): number | undefined => {
    const v = keys[k];
    return typeof v === 'number' && v > 0 && v !== USER_DEFINED ? v : undefined;
  };
  // GTModelTypeGeoKey: 1 projected, 2 geographic.
  if (keys.GTModelTypeGeoKey === 2) {
    const epsg = code('GeographicTypeGeoKey');
    return epsg === undefined ? {} : { epsg };
  }
  const epsg = code('ProjectedCSTypeGeoKey');
  if (epsg !== undefined) return { epsg };
  for (const k of ['PCSCitationGeoKey', 'GTCitationGeoKey']) {
    const v = keys[k];
    const m = typeof v === 'string' ? /ESRI PE String\s*=\s*((?:PROJCS|PROJCRS)\s*\[[\s\S]*\])/.exec(v) : null;
    if (m) return { wkt: m[1] };
  }
  return keys.GTModelTypeGeoKey === undefined && code('GeographicTypeGeoKey') !== undefined ? { epsg: code('GeographicTypeGeoKey') } : {};
}

/** geotiff.js's range requests, made with the viewer's {@link Fetch} so dropped folders work too. */
class FetchClient extends BaseClient {
  private readonly fetchFn: Fetch;

  constructor(url: string, fetchFn: Fetch) {
    super(url);
    this.fetchFn = fetchFn;
  }

  override async request(options: RequestInit = {}): Promise<BaseResponse> {
    const headers = options.headers ? Object.fromEntries(new Headers(options.headers)) : undefined;
    // Headers lowercases names; servers and blobResponse read either case.
    return new FetchResponse(await this.fetchFn(this.url, { headers, signal: options.signal ?? undefined }));
  }
}

class FetchResponse extends BaseResponse {
  private readonly response: Response;

  constructor(response: Response) {
    super();
    this.response = response;
  }

  override get ok(): boolean {
    return this.response.ok;
  }

  override get status(): number {
    return this.response.status;
  }

  override getHeader(name: string): string | undefined {
    return this.response.headers.get(name) ?? undefined;
  }

  override getData(): Promise<ArrayBuffer> {
    return this.response.arrayBuffer();
  }
}
