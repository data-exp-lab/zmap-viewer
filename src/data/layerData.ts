import type { LayerKind } from '../model/document';
import type { PointCloudData } from '../scene/pointCloud';
import type { Line2 } from '../scene/boundaries/drape';
import type { TileSource } from '../geo/geotiff';
import type { GeoRaster } from '../geo/raster';
import type { RegularGrid } from './grid';
import type { Hole, HoleSet } from './holes';

/**
 * Layers, wherever their data comes from. Every layer has a kind, which decides how it is drawn
 * and what its document entry holds, and an origin, which only says where its data came from.
 * The document never records the origin: a saved view applies to whatever layers a viewer has.
 */
export type LayerOrigin =
  /** A surface or image of the loaded dataset. */
  | 'dataset'
  /** A remote source, fetched for the current view. */
  | 'remote'
  /** Shipped with the viewer: the state and county lines. */
  | 'bundled'
  /** Put in at run time (SceneEngine.putLayer): from Python, a file, or an analysis. */
  | 'put';

export interface LayerInfo {
  id: string;
  label: string;
  kind: LayerKind;
  origin: LayerOrigin;
  /** A surface's unit color, `#rrggbb`. */
  color?: string;
  /** Where the data came from, for credit. */
  attribution?: string;
  /** Layers listed together, such as the holes of one hole set: picking the group picks them all. */
  group?: { id: string; label: string };
}

/**
 * A layer's data, by kind. Data stays out of the document. A tiled image holds a tile source
 * rather than pixels; see docs/data-types.md.
 */
export type LayerData =
  | { kind: 'surface'; grid: RegularGrid }
  | { kind: 'points'; points: PointCloudData }
  /** Polylines in WGS84 lon/lat (projected with the scene's CRS) or already in scene x/y. */
  | { kind: 'lines'; lines: Line2[]; coordinates: 'lonlat' | 'scene' }
  /** A whole image in its own CRS: 1 band (gray), 2 (gray, alpha), 3 (RGB) or 4 (RGBA). */
  | { kind: 'image'; raster: GeoRaster }
  /** A tiled image with overviews, loaded a tile at a time for the view. */
  | { kind: 'image'; tiles: TileSource }
  /** One drilled hole, with the set it belongs to: holes of a set share color scales and categories. */
  | { kind: 'hole'; hole: Hole; set: HoleSet };

/** Grid nodes, points or line vertices: what a layer's data holds, for progress and budgets. */
export function layerDataSize(data: LayerData): number {
  switch (data.kind) {
    case 'surface':
      return data.grid.nx * data.grid.ny;
    case 'points':
      return data.points.elevations.length;
    case 'lines':
      return data.lines.reduce((n, l) => n + l.length, 0);
    case 'image':
      if ('tiles' in data) return (data.tiles.levels[0]?.width ?? 0) * (data.tiles.levels[0]?.height ?? 0);
      return data.raster.width * data.raster.height;
    case 'hole':
      return Object.values(data.hole.values).reduce((n, v) => n + v.from.length, 0);
  }
}
