import type { GeoRaster, TileSource } from '@data-exp-lab/geo';
import type { Hole, HoleSet, RegularGrid } from '@data-exp-lab/formats';
import type { ColumnTable } from '@data-exp-lab/tables';
import type { Line2 } from './drape.ts';
import type { MeshFeature } from './meshes.ts';
import type { PointCloudData } from './points.ts';

/** Every kind of layer: it decides how a layer is drawn and which settings it has. */
export type LayerKind = 'surface' | 'points' | 'lines' | 'image' | 'hole' | 'mesh';
export const LAYER_KINDS: readonly LayerKind[] = ['surface', 'points', 'lines', 'image', 'hole', 'mesh'];

/** A layer's data, by kind. A tiled image holds a tile source rather than pixels. */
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
  | { kind: 'hole'; hole: Hole; set: HoleSet }
  /** Triangle meshes in scene x/y, elevations in feet, each with its row in `table`. */
  | { kind: 'mesh'; features: MeshFeature[]; table: ColumnTable | null };

/** Grid nodes, points, line vertices or triangles: what a layer's data holds, for progress and budgets. */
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
    case 'mesh':
      return data.features.reduce((n, f) => n + Math.floor(f.mesh.indices.length / 3), 0);
  }
}
