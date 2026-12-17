/**
 * Tiled images, independent of where the tiles come from. A {@link TileSource} is all the planner,
 * mosaic and loader need, so a pregenerated cache in another format (PMTiles, MBTiles, a directory
 * of tiles) needs only a reader that returns one. A Cloud-Optimized GeoTIFF is read by
 * `openGeoTiff` in geotiff.ts.
 */
import type { GeoTransform, RasterCrs } from './raster';

/** One level of a tiled image: the full image or one of its overviews. */
export interface TileLevel {
  width: number;
  height: number;
  tileWidth: number;
  tileHeight: number;
  transform: GeoTransform;
}

/** A tile's pixels, cropped at the image's edge: `bands` 8-bit samples per pixel, interleaved. */
export interface TileData {
  width: number;
  height: number;
  data: Uint8Array;
}

/** A tiled image read a tile at a time, at several resolutions. */
export interface TileSource {
  crs: RasterCrs;
  bands: number;
  nodata: number | null;
  /** Finest first; each level covers the same ground. */
  levels: TileLevel[];
  tile(level: number, tx: number, ty: number, signal?: AbortSignal): Promise<TileData>;
}
