import type { TileLevel } from '../geo/geotiff';
import { crsToPixel, type ToRasterCrs } from '../geo/raster';
import type { Footprint } from './footprint';

/**
 * Largest mosaic side, pixels: a 2048² RGBA mosaic is 16 MB in memory and as much again on the
 * GPU. A view needing more goes to a coarser level.
 */
export const MOSAIC_MAX_SIZE = 2048;

/** The tiles to show for a view: one level, a rectangle of its tiles, nearest the view's center first. */
export interface TilePlan {
  level: number;
  /** Tile index ranges, both ends inclusive. */
  tx0: number;
  tx1: number;
  ty0: number;
  ty1: number;
  order: [number, number][];
}

export interface TilePlanInput {
  levels: readonly TileLevel[];
  toRaster: ToRasterCrs;
  footprint: Pick<Footprint, 'polygon' | 'center' | 'groundMetersPerPixel' | 'missesGround'>;
  linearUnitMeters: number;
  /** Most tiles in a plan (they share one texture). */
  maxTiles?: number;
  /** Largest texture side, pixels. */
  maxTexture?: number;
  /** Image pixels to aim for per screen pixel at the view's center. */
  detail?: number;
}

/** Points along a polygon's edges, so a curved mapping into the image's CRS keeps its shape. */
function densify(polygon: readonly [number, number][], steps: number): [Float64Array, Float64Array] {
  const n = polygon.length;
  const xs = new Float64Array(n * steps);
  const ys = new Float64Array(n * steps);
  for (let k = 0; k < n; k++) {
    const [ax, ay] = polygon[k];
    const [bx, by] = polygon[(k + 1) % n];
    for (let s = 0; s < steps; s++) {
      xs[k * steps + s] = ax + ((bx - ax) * s) / steps;
      ys[k * steps + s] = ay + ((by - ay) * s) / steps;
    }
  }
  return [xs, ys];
}

/**
 * Picks the coarsest level that is at least as sharp as the screen at the view's center, and the
 * tiles of it under the ground in view. A level whose tiles would not fit one texture or the tile
 * budget gives way to the next coarser one. Null when the view shows none of the image.
 */
export function planTiles(input: TilePlanInput): TilePlan | null {
  const { levels, toRaster, footprint } = input;
  const maxTiles = input.maxTiles ?? 64;
  const maxTexture = input.maxTexture ?? MOSAIC_MAX_SIZE;
  const detail = input.detail ?? 1;
  if (footprint.missesGround || footprint.polygon.length < 3 || levels.length === 0) return null;
  const base = levels[0];

  // The ground in view, in the finest level's pixels.
  const [xs, ys] = densify(footprint.polygon, 8);
  toRaster(xs, ys);
  let [minx, maxx, miny, maxy] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let k = 0; k < xs.length; k++) {
    const [px, py] = crsToPixel(base.transform, xs[k], ys[k]);
    if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
    minx = Math.min(minx, px);
    maxx = Math.max(maxx, px);
    miny = Math.min(miny, py);
    maxy = Math.max(maxy, py);
  }
  if (!(minx <= maxx) || maxx <= 0 || maxy <= 0 || minx >= base.width || miny >= base.height) return null;

  // Finest-level pixels per screen pixel at the center.
  const step = footprint.groundMetersPerPixel / input.linearUnitMeters;
  const [cx, cy] = footprint.center;
  const px = Float64Array.of(cx, cx + step, cx);
  const py = Float64Array.of(cy, cy, cy + step);
  toRaster(px, py);
  const p = [0, 1, 2].map((k) => crsToPixel(base.transform, px[k], py[k]));
  const perScreenPixel = Math.max(Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]), Math.hypot(p[2][0] - p[0][0], p[2][1] - p[0][1]));
  const scale = (l: TileLevel): number => l.width / base.width;

  let level = 0;
  if (Number.isFinite(perScreenPixel)) {
    for (let k = levels.length - 1; k >= 0; k--) {
      if (perScreenPixel * scale(levels[k]) >= detail) {
        level = k;
        break;
      }
    }
  }
  for (; ; level++) {
    const l = levels[level];
    const sx = scale(l);
    const sy = l.height / base.height;
    const tx0 = Math.max(0, Math.floor((minx * sx) / l.tileWidth));
    const tx1 = Math.min(Math.ceil(l.width / l.tileWidth) - 1, Math.floor((maxx * sx) / l.tileWidth));
    const ty0 = Math.max(0, Math.floor((miny * sy) / l.tileHeight));
    const ty1 = Math.min(Math.ceil(l.height / l.tileHeight) - 1, Math.floor((maxy * sy) / l.tileHeight));
    const count = (tx1 - tx0 + 1) * (ty1 - ty0 + 1);
    const fits = count <= maxTiles && (tx1 - tx0 + 1) * l.tileWidth + 2 <= maxTexture && (ty1 - ty0 + 1) * l.tileHeight + 2 <= maxTexture;
    if (fits || level === levels.length - 1) {
      // Nearest the center first: its tile is what the eye is on.
      const c = p[0];
      const ctx = (c[0] * sx) / l.tileWidth - 0.5;
      const cty = (c[1] * sy) / l.tileHeight - 0.5;
      const order: [number, number][] = [];
      for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) order.push([tx, ty]);
      order.sort((a, b) => Math.hypot(a[0] - ctx, a[1] - cty) - Math.hypot(b[0] - ctx, b[1] - cty));
      return { level, tx0, tx1, ty0, ty1, order };
    }
  }
}
