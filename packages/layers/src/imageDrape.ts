import { cellZ, type RegularGrid } from '@data-exp-lab/formats';
import { crsToPixel, type GeoRaster, type ToRasterCrs } from '@data-exp-lab/geo';
import type { Vec3 } from '@data-exp-lab/core';

/** Texture side limit: 4096 is the most WebGL guarantees in practice. */
export const MAX_TEXTURE_SIZE = 4096;

/** An image as a texture: RGBA, bottom row first (as vtkImageData holds it). */
export interface ImageTexture {
  width: number;
  height: number;
  rgba: Uint8Array;
}

/**
 * The raster as RGBA with a one-pixel transparent border. The texture clamps to its edge, so mesh
 * cells that reach past the image sample the border: the image ends at its own edge, not at the
 * mesh's. 1 band is gray, 2 gray and alpha, 3 RGB, 4 RGBA. A band whose values all lie in 0–255 is
 * used as is; any other is stretched from its minimum to its maximum. Empty pixels are transparent.
 */
export function rasterTexture(r: GeoRaster, maxSize = MAX_TEXTURE_SIZE): ImageTexture {
  const n = r.bands.length;
  if (n < 1 || n > 4) throw new Error(`an image needs 1 to 4 bands, not ${n}`);
  const width = r.width + 2;
  const height = r.height + 2;
  if (width > maxSize || height > maxSize) throw new Error(`the image is ${r.width} × ${r.height} pixels; one texture holds at most ${maxSize - 2} a side`);
  const scales = r.bands.map((band) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of band) {
      if (Number.isNaN(v) || v === r.nodata) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    if (lo >= 0 && hi <= 255) return { lo: 0, k: 1 };
    return { lo, k: hi > lo ? 255 / (hi - lo) : 0 };
  });
  const value = (b: number, p: number): number => Math.round((r.bands[b][p] - scales[b].lo) * scales[b].k);
  const rgba = new Uint8Array(width * height * 4);
  for (let row = 0; row < r.height; row++) {
    const out = (r.height - row) * width + 1;
    for (let col = 0; col < r.width; col++) {
      const p = row * r.width + col;
      let empty = false;
      for (let b = 0; b < n; b++) {
        const v = r.bands[b][p];
        if (Number.isNaN(v) || v === r.nodata) empty = true;
      }
      const o = (out + col) * 4;
      if (empty) continue;
      const gray = n <= 2;
      rgba[o] = value(0, p);
      rgba[o + 1] = gray ? rgba[o] : value(1, p);
      rgba[o + 2] = gray ? rgba[o] : value(2, p);
      rgba[o + 3] = n === 2 ? value(1, p) : n === 4 ? value(3, p) : 255;
    }
  }
  return { width, height, rgba };
}

export interface DrapedImageMesh {
  /** xyz triples, origin subtracted. */
  points: Float32Array;
  /** Texture coordinates into {@link rasterTexture}'s output, two per point. */
  tcoords: Float32Array;
  /** vtk cell array of triangles: `3, a, b, c` each. */
  polys: Uint32Array;
}

export interface DrapeImageOptions {
  origin?: Vec3;
  /** Fewest cells across the image's footprint, so a coarse target (the flat plane) still follows the image's CRS. */
  minCells?: number;
  /** Most mesh nodes from subdividing; the target's own nodes are never thinned. */
  maxNodes?: number;
  /** Subdivide to about a node per image pixel (within `maxNodes`), for images drawn by value. */
  fitPixels?: boolean;
}

const EMPTY: DrapedImageMesh = { points: new Float32Array(), tcoords: new Float32Array(), polys: new Uint32Array() };

/**
 * A mesh on `grid`, the part under the image, with texture coordinates into the image. Each node is
 * taken into the image's CRS and then to its pixel, so the image is placed exactly at the nodes and
 * linearly between them; no resampling. The mesh follows the grid's own triangles (subdivided where
 * the grid is coarse), so it lies on the surface as the scene draws it.
 */
export function drapeImage(
  grid: RegularGrid,
  raster: Pick<GeoRaster, 'width' | 'height' | 'transform'>,
  toRaster: ToRasterCrs,
  opts: DrapeImageOptions = {},
): DrapedImageMesh {
  const { nx, ny, dx, dy, xmin, ymin, values } = grid;
  const [ox, oy, oz] = opts.origin ?? [0, 0, 0];
  const minCells = opts.minCells ?? 64;
  const maxNodes = opts.maxNodes ?? 1_000_000;
  const tw = raster.width + 2;
  const th = raster.height + 2;

  /** Texture coordinates of scene points, in place over xs and ys; NaN where the CRS cannot map. */
  const toTexture = (xs: Float64Array, ys: Float64Array): void => {
    toRaster(xs, ys);
    for (let k = 0; k < xs.length; k++) {
      const [col, row] = Number.isFinite(xs[k]) && Number.isFinite(ys[k]) ? crsToPixel(raster.transform, xs[k], ys[k]) : [NaN, NaN];
      xs[k] = (col + 1) / tw;
      ys[k] = 1 - (row + 1) / th;
    }
  };
  const inside = (u: number, v: number): boolean => u >= 0 && u <= 1 && v >= 0 && v <= 1;

  // The cells that fall on the image, found on a lattice fine enough to catch an image that lies
  // inside a cell of a coarse target (the flat plane is one cell).
  const k0 = Math.max(1, Math.ceil(minCells / Math.max(nx - 1, ny - 1)));
  const sx = (nx - 1) * k0 + 1;
  const sy = (ny - 1) * k0 + 1;
  const xs = new Float64Array(sx * sy);
  const ys = new Float64Array(sx * sy);
  for (let J = 0; J < sy; J++) {
    for (let I = 0; I < sx; I++) {
      xs[J * sx + I] = xmin + (I / k0) * dx;
      ys[J * sx + I] = ymin + (J / k0) * dy;
    }
  }
  toTexture(xs, ys);
  let [I0, I1, J0, J1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let J = 0; J < sy; J++) {
    for (let I = 0; I < sx; I++) {
      if (!inside(xs[J * sx + I], ys[J * sx + I])) continue;
      I0 = Math.min(I0, I);
      I1 = Math.max(I1, I);
      J0 = Math.min(J0, J);
      J1 = Math.max(J1, J);
    }
  }
  if (I0 > I1) return EMPTY;
  // The grid cells holding those lattice nodes, and one more around them.
  const i0 = Math.max(0, Math.floor(I0 / k0) - 1);
  const i1 = Math.min(nx - 1, Math.ceil(I1 / k0) + 1);
  const j0 = Math.max(0, Math.floor(J0 / k0) - 1);
  const j1 = Math.min(ny - 1, Math.ceil(J1 / k0) + 1);
  const ci = i1 - i0;
  const cj = j1 - j0;
  if (ci === 0 || cj === 0) return EMPTY;

  // Subdivide each cell k × k; the grid's diagonals then run through sub-cell corners, so every
  // sub-triangle lies in one of the grid's triangles. Only a window of the subdivided cells is
  // built: the image's extent and one first-pass step around it, which matters when the image is
  // small in a large cell (the flat plane is one cell across the whole domain).
  const spanI = (I1 - I0 + 1) / k0;
  const spanJ = (J1 - J0 + 1) / k0;
  let k = Math.max(1, Math.ceil(minCells / Math.max(ci, cj)));
  if (opts.fitPixels) {
    // Image pixels crossed by one first-pass step, at a node in the middle of the image.
    const Im = Math.min(sx - 2, Math.round((I0 + I1) / 2));
    const Jm = Math.min(sy - 2, Math.round((J0 + J1) / 2));
    const m = Jm * sx + Im;
    const step = (n: number) => Math.hypot((xs[n] - xs[m]) * tw, (ys[n] - ys[m]) * th);
    const perStep = Math.max(step(m + 1), step(m + sx));
    if (Number.isFinite(perStep)) k = Math.max(k, Math.ceil(k0 * perStep));
  }
  const window = (k: number) => {
    const Ga = Math.max(0, Math.floor(((I0 - 1) / k0 - i0) * k));
    const Gb = Math.min(ci * k, Math.ceil(((I1 + 1) / k0 - i0) * k));
    const Ha = Math.max(0, Math.floor(((J0 - 1) / k0 - j0) * k));
    const Hb = Math.min(cj * k, Math.ceil(((J1 + 1) / k0 - j0) * k));
    return { Ga, Ha, mx: Gb - Ga + 1, my: Hb - Ha + 1 };
  };
  k = Math.max(1, Math.min(k, Math.floor(Math.sqrt(maxNodes / ((spanI + 2 / k0) * (spanJ + 2 / k0))))));
  while (k > 1 && window(k).mx * window(k).my > maxNodes) k--;
  const { Ga, Ha, mx, my } = window(k);
  const px = new Float64Array(mx * my);
  const py = new Float64Array(mx * my);
  const pz = new Float64Array(mx * my);
  const node = (i: number, j: number): number => values[j * nx + i];
  const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
  for (let J = 0; J < my; J++) {
    const H = Ha + J;
    const j = Math.min(j0 + Math.floor(H / k), ny - 2);
    const rv = H - (j - j0) * k;
    for (let I = 0; I < mx; I++) {
      const G = Ga + I;
      const i = Math.min(i0 + Math.floor(G / k), nx - 2);
      const ru = G - (i - i0) * k;
      const [fu, fv] = [ru / k, rv / k];
      const p = J * mx + I;
      px[p] = xmin + (i + fu) * dx;
      py[p] = ymin + (j + fv) * dy;
      // On a node or an edge, only its own nodes count, so an empty node of a neighbouring cell
      // does not empty a point the drawn cell shares.
      const onU = ru === 0 || ru === k;
      const onV = rv === 0 || rv === k;
      if (onU && onV) pz[p] = node(i + ru / k, j + rv / k);
      else if (onU) pz[p] = lerp(node(i + ru / k, j), node(i + ru / k, j + 1), fv);
      else if (onV) pz[p] = lerp(node(i, j + rv / k), node(i + 1, j + rv / k), fu);
      else if (ru === rv) pz[p] = lerp(node(i, j), node(i + 1, j + 1), fu);
      else pz[p] = cellZ(values, nx, i, j, fu, fv);
    }
  }
  const us = Float64Array.from(px);
  const vs = Float64Array.from(py);
  toTexture(us, vs);

  const used = new Int32Array(mx * my).fill(-1);
  const polys: number[] = [];
  const triangle = (a: number, b: number, c: number): void => {
    if (!(Number.isFinite(pz[a]) && Number.isFinite(pz[b]) && Number.isFinite(pz[c]))) return;
    if (!(Number.isFinite(us[a] + vs[a] + us[b] + vs[b] + us[c] + vs[c]))) return;
    if (!inside(us[a], vs[a]) && !inside(us[b], vs[b]) && !inside(us[c], vs[c])) return;
    polys.push(3, a, b, c);
    used[a] = used[b] = used[c] = 0;
  };
  // The surface leaves out cells with an empty corner; so does the image.
  const drawn = (i: number, j: number): boolean =>
    Number.isFinite(node(i, j) + node(i + 1, j) + node(i, j + 1) + node(i + 1, j + 1));
  for (let J = 0; J < my - 1; J++) {
    for (let I = 0; I < mx - 1; I++) {
      if (!drawn(i0 + Math.floor((Ga + I) / k), j0 + Math.floor((Ha + J) / k))) continue;
      const a = J * mx + I;
      const b = a + 1;
      const d = a + mx;
      const c = d + 1;
      triangle(a, b, c);
      triangle(a, c, d);
    }
  }
  if (polys.length === 0) return EMPTY;

  let count = 0;
  for (let p = 0; p < used.length; p++) if (used[p] === 0) used[p] = count++;
  const points = new Float32Array(count * 3);
  const tcoords = new Float32Array(count * 2);
  for (let p = 0; p < used.length; p++) {
    const q = used[p];
    if (q < 0) continue;
    points[3 * q] = px[p] - ox;
    points[3 * q + 1] = py[p] - oy;
    points[3 * q + 2] = pz[p] - oz;
    tcoords[2 * q] = us[p];
    tcoords[2 * q + 1] = vs[p];
  }
  const out = Uint32Array.from(polys);
  for (let t = 0; t < out.length; t += 4) {
    out[t + 1] = used[out[t + 1]];
    out[t + 2] = used[out[t + 2]];
    out[t + 3] = used[out[t + 3]];
  }
  return { points, tcoords, polys: out };
}

/** Most mesh nodes for an image drawn by value (about 50 bytes each, on the CPU and the GPU). */
export const MAX_VALUE_NODES = 1_000_000;

/**
 * An image's first band as values, top row first: NaN where any band is nodata or NaN, or where a
 * second band (an alpha) is 0.
 */
export function rasterValues(r: GeoRaster): Float32Array {
  const out = Float32Array.from(r.bands[0]);
  for (let p = 0; p < out.length; p++) {
    if (out[p] === r.nodata || (r.bands.length === 2 && (r.bands[1][p] === 0 || r.bands[1][p] === r.nodata))) out[p] = NaN;
  }
  return out;
}

/**
 * The values under texture coordinates from {@link drapeImage} (into the image with its one-pixel
 * border), bilinear between pixel centres, or the nearest pixel's where a neighbour is empty; NaN
 * off the image. Into `out`, which it returns.
 */
export function sampleValues(
  tcoords: Float32Array<ArrayBufferLike>,
  width: number,
  height: number,
  values: Float32Array<ArrayBufferLike>,
  out: Float32Array<ArrayBufferLike> = new Float32Array(tcoords.length / 2),
): Float32Array<ArrayBufferLike> {
  const tw = width + 2;
  const th = height + 2;
  const at = (c: number, r: number): number => values[Math.min(height - 1, Math.max(0, r)) * width + Math.min(width - 1, Math.max(0, c))];
  for (let q = 0; q < out.length; q++) {
    const col = tcoords[2 * q] * tw - 1;
    const row = (1 - tcoords[2 * q + 1]) * th - 1;
    if (!(col >= 0 && col <= width && row >= 0 && row <= height)) {
      out[q] = NaN;
      continue;
    }
    const fx = col - 0.5;
    const fy = row - 0.5;
    const c0 = Math.floor(fx);
    const r0 = Math.floor(fy);
    const u = fx - c0;
    const v = fy - r0;
    const a = at(c0, r0);
    const b = at(c0 + 1, r0);
    const c = at(c0, r0 + 1);
    const d = at(c0 + 1, r0 + 1);
    const bilinear = (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
    out[q] = Number.isNaN(bilinear) ? at(Math.round(fx), Math.round(fy)) : bilinear;
  }
  return out;
}

/** The range of {@link rasterValues}, or null when every pixel is empty. */
export function rasterValueRange(r: GeoRaster): [number, number] | null {
  const values = rasterValues(r);
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return lo <= hi ? [lo, hi] : null;
}
