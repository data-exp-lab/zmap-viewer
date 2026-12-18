import type { RegularGrid } from '@data-exp-lab/formats';
import { crsToPixel, type GeoRaster, type ToRasterCrs } from '@data-exp-lab/geo';
import { rasterValues, sampleValues } from './imageDrape.ts';

export interface HeightFieldOptions {
  /** Feet per unit of the image's values. */
  scale: number;
  /** Feet added after scaling. */
  offset: number;
  /** Most grid nodes; the grid is about a node per image pixel within it. */
  maxNodes?: number;
}

/** Most nodes of a height field built from an image (4 bytes each here, more once meshed). */
export const MAX_HEIGHT_NODES = 1_000_000;

/**
 * A one-band image as a height field in the scene: a regular grid over the part of `extent` that
 * the image covers, about a node per pixel, each node `value × scale + offset` (bilinear between
 * pixel centres; NaN off the image or where it is empty). Null when the image is not in `extent`.
 * The image can be in any CRS that `toRaster` reaches; the grid is in the scene's.
 */
export function rasterHeightField(
  raster: GeoRaster,
  toRaster: ToRasterCrs,
  extent: Pick<RegularGrid, 'xmin' | 'ymin'> & { xmax: number; ymax: number },
  opts: HeightFieldOptions,
): RegularGrid | null {
  const maxNodes = opts.maxNodes ?? MAX_HEIGHT_NODES;
  const tw = raster.width + 2;
  const th = raster.height + 2;
  /** Scene points to texture coordinates (into the image with a one-pixel border), in place. */
  const toTexture = (xs: Float64Array, ys: Float64Array): void => {
    toRaster(xs, ys);
    for (let k = 0; k < xs.length; k++) {
      const [col, row] = Number.isFinite(xs[k]) && Number.isFinite(ys[k]) ? crsToPixel(raster.transform, xs[k], ys[k]) : [NaN, NaN];
      xs[k] = (col + 1) / tw;
      ys[k] = 1 - (row + 1) / th;
    }
  };

  // Where the image lies in the extent, on a coarse lattice, with a step around it.
  const n = 65;
  const sx = (extent.xmax - extent.xmin) / (n - 1);
  const sy = (extent.ymax - extent.ymin) / (n - 1);
  if (!(sx > 0 && sy > 0)) return null;
  const xs = new Float64Array(n * n);
  const ys = new Float64Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      xs[j * n + i] = extent.xmin + i * sx;
      ys[j * n + i] = extent.ymin + j * sy;
    }
  }
  toTexture(xs, ys);
  let [i0, i1, j0, j1] = [Infinity, -Infinity, Infinity, -Infinity];
  let pixelsPerStep = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const p = j * n + i;
      if (!(xs[p] >= 0 && xs[p] <= 1 && ys[p] >= 0 && ys[p] <= 1)) continue;
      i0 = Math.min(i0, i);
      i1 = Math.max(i1, i);
      j0 = Math.min(j0, j);
      j1 = Math.max(j1, j);
      if (i + 1 < n && j + 1 < n) {
        const step = (q: number) => Math.hypot((xs[q] - xs[p]) * tw, (ys[q] - ys[p]) * th);
        const s = Math.max(step(p + 1), step(p + n));
        if (Number.isFinite(s)) pixelsPerStep = Math.max(pixelsPerStep, s);
      }
    }
  }
  if (i0 > i1) return null;
  i0 = Math.max(0, i0 - 1);
  j0 = Math.max(0, j0 - 1);
  i1 = Math.min(n - 1, i1 + 1);
  j1 = Math.min(n - 1, j1 + 1);
  if (i1 === i0 || j1 === j0) return null;

  // About a node per pixel, within maxNodes.
  const k0 = Math.max(1, pixelsPerStep);
  let k = Math.max(1, Math.min(k0, Math.sqrt(maxNodes / (((i1 - i0) + 1) * ((j1 - j0) + 1)))));
  let nx = Math.max(2, Math.round((i1 - i0) * k) + 1);
  let ny = Math.max(2, Math.round((j1 - j0) * k) + 1);
  while (nx * ny > maxNodes && k > 1 / 64) {
    k *= 0.9;
    nx = Math.max(2, Math.round((i1 - i0) * k) + 1);
    ny = Math.max(2, Math.round((j1 - j0) * k) + 1);
  }
  const xmin = extent.xmin + i0 * sx;
  const ymin = extent.ymin + j0 * sy;
  const dx = ((i1 - i0) * sx) / (nx - 1);
  const dy = ((j1 - j0) * sy) / (ny - 1);
  const gx = new Float64Array(nx * ny);
  const gy = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      gx[j * nx + i] = xmin + i * dx;
      gy[j * nx + i] = ymin + j * dy;
    }
  }
  toTexture(gx, gy);
  const tcoords = new Float32Array(nx * ny * 2);
  for (let p = 0; p < nx * ny; p++) {
    tcoords[2 * p] = gx[p];
    tcoords[2 * p + 1] = gy[p];
  }
  const values = sampleValues(tcoords, raster.width, raster.height, rasterValues(raster)) as Float32Array;
  for (let p = 0; p < values.length; p++) values[p] = values[p] * opts.scale + opts.offset;
  return { nx, ny, xmin, ymin, dx, dy, values };
}
