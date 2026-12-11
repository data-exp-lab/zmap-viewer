import type { SceneTransform } from '../../geo/crs';
import type { ZmapGrid } from '../../data/zmap';
import type { Vec3 } from '../layers';

export type Point2 = [number, number];
export type Line2 = Point2[];

/** The shape of `il-boundaries.json`, written by `npm run boundaries`. */
export interface BoundaryData {
  source: string;
  vintage: number;
  state: Line2[];
  county: Line2[];
}

export type DrapeGrid = Pick<ZmapGrid, 'nx' | 'ny' | 'xmin' | 'ymin' | 'dx' | 'dy' | 'values'>;

/** A surface to drape lines on: a ZMAP surface, or the flat plane from {@link flatDrapeTarget}. */
export interface DrapeTarget {
  id: string;
  label: string;
  grid: DrapeGrid;
  /** Overrides {@link DrapeOptions.maxSegment}. */
  maxSegment?: number;
}

export const FLAT_TARGET_ID = '__flat-top__';

/**
 * A horizontal plane at the highest elevation of all surfaces, covering the combined x/y extent
 * of their grids, so lines show around the data as well as on it. `minTop` raises it, so that it
 * stays above other data such as a remote elevation layer.
 */
export function flatDrapeTarget(
  surfaces: readonly { grid: DrapeGrid; zmax: number }[],
  minTop?: number | null,
): DrapeTarget | null {
  let xmin = Infinity;
  let xmax = -Infinity;
  let ymin = Infinity;
  let ymax = -Infinity;
  let z = -Infinity;
  for (const { grid, zmax } of surfaces) {
    xmin = Math.min(xmin, grid.xmin);
    xmax = Math.max(xmax, grid.xmin + (grid.nx - 1) * grid.dx);
    ymin = Math.min(ymin, grid.ymin);
    ymax = Math.max(ymax, grid.ymin + (grid.ny - 1) * grid.dy);
    if (Number.isFinite(zmax)) z = Math.max(z, zmax);
  }
  if (!(xmax > xmin && ymax > ymin && Number.isFinite(z))) return null;
  if (minTop != null && Number.isFinite(minTop)) z = Math.max(z, minTop);
  return {
    id: FLAT_TARGET_ID,
    label: 'Flat, top of data',
    grid: { nx: 2, ny: 2, xmin, ymin, dx: xmax - xmin, dy: ymax - ymin, values: new Float32Array(4).fill(z) },
    maxSegment: Infinity,
  };
}

export interface DrapeOptions {
  /** Subtracted from every output point. */
  origin?: Vec3;
  /** Longest segment allowed, scene units. Defaults to half the smaller grid spacing. */
  maxSegment?: number;
}

export interface DrapedLines {
  /** xyz triples, origin subtracted. */
  points: Float32Array;
  /** vtk cell array: `n, i0, ..., i(n-1)` for each polyline. */
  lines: Uint32Array;
}

/**
 * Lon/lat lines to scene x/y. A point the transform cannot map splits its line there.
 * The transform takes WGS84; Census NAD83 input is about 1 m off, which is accepted.
 */
export function projectLines(lines: readonly Line2[], transform: Pick<SceneTransform, 'lonLatToSceneBatch'>): Line2[] {
  let total = 0;
  for (const line of lines) total += line.length;
  const xs = new Float64Array(total);
  const ys = new Float64Array(total);
  let k = 0;
  for (const line of lines) {
    for (const [lon, lat] of line) {
      xs[k] = lon;
      ys[k] = lat;
      k++;
    }
  }
  transform.lonLatToSceneBatch(xs, ys);

  const out: Line2[] = [];
  k = 0;
  for (const line of lines) {
    let piece: Line2 = [];
    for (let i = 0; i < line.length; i++, k++) {
      if (Number.isFinite(xs[k]) && Number.isFinite(ys[k])) {
        piece.push([xs[k], ys[k]]);
      } else {
        if (piece.length >= 2) out.push(piece);
        piece = [];
      }
    }
    if (piece.length >= 2) out.push(piece);
  }
  return out;
}

/** Liang–Barsky: the parameter range of p0→p1 inside the box, or null. */
function clipSegment(x0: number, y0: number, x1: number, y1: number, box: [number, number, number, number]): [number, number] | null {
  const ddx = x1 - x0;
  const ddy = y1 - y0;
  let t0 = 0;
  let t1 = 1;
  const edges: [number, number][] = [
    [-ddx, x0 - box[0]],
    [ddx, box[1] - x0],
    [-ddy, y0 - box[2]],
    [ddy, box[3] - y0],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 < t1 ? [t0, t1] : null;
}

/** Parameters in (t0, t1) where `a + t * b` is an integer. */
function integerCrossings(a: number, b: number, t0: number, t1: number, out: number[]): void {
  if (b === 0) return;
  const v0 = a + t0 * b;
  const v1 = a + t1 * b;
  const lo = Math.floor(Math.min(v0, v1)) + 1;
  const hi = Math.ceil(Math.max(v0, v1)) - 1;
  for (let n = lo; n <= hi; n++) out.push((n - a) / b);
}

/**
 * Drapes scene x/y lines on a grid surface. Lines are clipped to the grid, cut at every grid line
 * and cell diagonal, and densified; z is interpolated on the same triangles `SurfaceLayer` draws
 * (each cell split along its (i, j)–(i+1, j+1) diagonal), so a draped line lies exactly on the
 * rendered surface. Lines are split where they cross a cell with a null node, which the surface
 * does not draw.
 */
export function drapeLines(lines: readonly Line2[], grid: DrapeGrid, options: DrapeOptions = {}): DrapedLines {
  const { nx, ny, xmin, ymin, dx, dy, values } = grid;
  const [ox, oy, oz] = options.origin ?? [0, 0, 0];
  const maxSegment = options.maxSegment ?? Math.min(dx, dy) / 2;
  const points: number[] = [];
  const cells: number[] = [];
  if (nx < 2 || ny < 2) return { points: new Float32Array(), lines: new Uint32Array() };
  const box: [number, number, number, number] = [xmin, xmin + (nx - 1) * dx, ymin, ymin + (ny - 1) * dy];

  let piece: number[] = [];
  let open = false;
  const flush = (): void => {
    const n = piece.length / 3;
    if (n >= 2) {
      const first = points.length / 3;
      cells.push(n);
      for (let i = 0; i < n; i++) cells.push(first + i);
      for (const v of piece) points.push(v);
    }
    piece = [];
    open = false;
  };

  const cellValid = (i: number, j: number): boolean => {
    const a = j * nx + i;
    return (
      Number.isFinite(values[a]) &&
      Number.isFinite(values[a + 1]) &&
      Number.isFinite(values[a + nx]) &&
      Number.isFinite(values[a + nx + 1])
    );
  };

  /** z at grid coordinates (u, v), on the triangle of cell (i, j) chosen by `upper`. */
  const zAt = (u: number, v: number, i: number, j: number, upper: boolean): number => {
    const a = j * nx + i;
    const za = values[a];
    const zb = values[a + 1];
    const zc = values[a + nx + 1];
    const zd = values[a + nx];
    const fu = u - i;
    const fv = v - j;
    return upper ? za + (zc - zd) * fu + (zd - za) * fv : za + (zb - za) * fu + (zc - zb) * fv;
  };

  const ts: number[] = [];
  for (const line of lines) {
    flush();
    for (let s = 0; s + 1 < line.length; s++) {
      const [x0, y0] = line[s];
      const [x1, y1] = line[s + 1];
      const clip = clipSegment(x0, y0, x1, y1, box);
      if (!clip) {
        flush();
        continue;
      }
      const [t0, t1] = clip;
      if (t0 > 0) flush();

      const u0 = (x0 - xmin) / dx;
      const v0 = (y0 - ymin) / dy;
      const du = (x1 - x0) / dx;
      const dv = (y1 - y0) / dy;
      ts.length = 0;
      ts.push(t0, t1);
      integerCrossings(u0, du, t0, t1, ts);
      integerCrossings(v0, dv, t0, t1, ts);
      integerCrossings(u0 - v0, du - dv, t0, t1, ts);
      const length = Math.hypot(x1 - x0, y1 - y0) * (t1 - t0);
      const steps = Number.isFinite(maxSegment) ? Math.ceil(length / maxSegment) : 1;
      for (let k = 1; k < steps; k++) ts.push(t0 + ((t1 - t0) * k) / steps);
      ts.sort((a, b) => a - b);

      for (let k = 0; k + 1 < ts.length; k++) {
        const ta = ts[k];
        const tb = ts[k + 1];
        if (tb - ta <= 1e-12) continue;
        const tm = (ta + tb) / 2;
        const um = u0 + tm * du;
        const vm = v0 + tm * dv;
        const i = Math.min(nx - 2, Math.max(0, Math.floor(um)));
        const j = Math.min(ny - 2, Math.max(0, Math.floor(vm)));
        if (!cellValid(i, j)) {
          flush();
          continue;
        }
        const upper = vm - j > um - i;
        if (!open) {
          const ua = u0 + ta * du;
          const va = v0 + ta * dv;
          piece.push(x0 + ta * (x1 - x0) - ox, y0 + ta * (y1 - y0) - oy, zAt(ua, va, i, j, upper) - oz);
          open = true;
        }
        const ub = u0 + tb * du;
        const vb = v0 + tb * dv;
        piece.push(x0 + tb * (x1 - x0) - ox, y0 + tb * (y1 - y0) - oy, zAt(ub, vb, i, j, upper) - oz);
      }
      if (t1 < 1) flush();
    }
  }
  flush();
  return { points: Float32Array.from(points), lines: Uint32Array.from(cells) };
}
