/**
 * Tiled images, independent of where the tiles come from. A {@link TileSource} is all the planner,
 * mosaic and loader need, so a pregenerated cache in another format (PMTiles, MBTiles, a directory
 * of tiles) needs only a reader that returns one. A Cloud-Optimized GeoTIFF is read by
 * `openGeoTiff` in geotiff.ts.
 */
import type { GeoTransform, RasterCrs } from './raster.ts';

/** One level of a tiled image: the full image or one of its overviews. */
export interface TileLevel {
  width: number;
  height: number;
  tileWidth: number;
  tileHeight: number;
  transform: GeoTransform;
}

/** Samples of a tile: 8-bit for images of 3 or 4 bands; any of these for 1 or 2. */
export type TileArray = Uint8Array | Int8Array | Uint16Array | Int16Array | Uint32Array | Int32Array | Float32Array | Float64Array;

/** A tile's pixels, cropped at the image's edge: `bands` samples per pixel, interleaved. */
export interface TileData {
  width: number;
  height: number;
  data: TileArray;
}

/** A tiled image read a tile at a time, at several resolutions. */
export interface TileSource {
  crs: RasterCrs;
  bands: number;
  nodata: number | null;
  /** For 1 or 2 bands (a value and an alpha), the first band's range, as far as is known at opening. */
  valueRange: [number, number] | null;
  /** Finest first; each level covers the same ground. */
  levels: TileLevel[];
  tile(level: number, tx: number, ty: number, signal?: AbortSignal): Promise<TileData>;
}
