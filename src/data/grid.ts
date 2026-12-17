/**
 * A height field on a regular grid in the scene's projected CRS, whatever file it came from (ZMAP
 * today; a GeoTIFF height field would be another reader, see readers.ts). Analysis and the scene
 * use this, not a file format's own type.
 */
export interface RegularGrid {
  nx: number;
  ny: number;
  /** First node, in the scene CRS's linear unit. */
  xmin: number;
  ymin: number;
  /** Node spacing; positive. */
  dx: number;
  dy: number;
  /** Row-major from the bottom-left: index = j * nx + i, row j = 0 at ymin. NaN for empty nodes. */
  values: Float32Array;
}

export interface GridStats {
  zmin: number;
  zmax: number;
  nullCount: number;
}

export function gridStats(grid: Pick<RegularGrid, 'values'>): GridStats {
  let zmin = Infinity;
  let zmax = -Infinity;
  let nullCount = 0;
  for (const v of grid.values) {
    if (Number.isNaN(v)) {
      nullCount++;
      continue;
    }
    if (v < zmin) zmin = v;
    if (v > zmax) zmax = v;
  }
  return { zmin, zmax, nullCount };
}

/** [xmin, xmax, ymin, ymax] of the nodes. */
export function gridExtent(g: Pick<RegularGrid, 'nx' | 'ny' | 'xmin' | 'ymin' | 'dx' | 'dy'>): [number, number, number, number] {
  return [g.xmin, g.xmin + (g.nx - 1) * g.dx, g.ymin, g.ymin + (g.ny - 1) * g.dy];
}

/**
 * z inside cell (i, j) at fractions (fu, fv) from its lower-left node, on the same two triangles the
 * scene draws: (i,j)-(i+1,j)-(i+1,j+1) below the diagonal and (i,j)-(i+1,j+1)-(i,j+1) above it.
 * `upper` picks the triangle for a point on the diagonal; by default the point's own side.
 */
export function cellZ(values: Float32Array, nx: number, i: number, j: number, fu: number, fv: number, upper = fv > fu): number {
  const a = j * nx + i;
  const za = values[a];
  const zb = values[a + 1];
  const zc = values[a + nx + 1];
  const zd = values[a + nx];
  return upper ? za + (zc - zd) * fu + (zd - za) * fv : za + (zb - za) * fu + (zc - zb) * fv;
}

export interface GridSample {
  z: number;
  /** The cell's lower-left node. */
  i: number;
  j: number;
  /** The node nearest (x, y). */
  nearest: { i: number; j: number };
}

/**
 * The surface at (x, y) as the scene draws it, or null outside the grid or in a cell with an empty
 * corner (the scene leaves those out).
 */
export function sampleGrid(g: RegularGrid, x: number, y: number): GridSample | null {
  const u = (x - g.xmin) / g.dx;
  const v = (y - g.ymin) / g.dy;
  if (!(u >= 0 && v >= 0 && u <= g.nx - 1 && v <= g.ny - 1)) return null;
  const i = Math.min(g.nx - 2, Math.floor(u));
  const j = Math.min(g.ny - 2, Math.floor(v));
  const a = j * g.nx + i;
  const { values, nx } = g;
  if (!(Number.isFinite(values[a]) && Number.isFinite(values[a + 1]) && Number.isFinite(values[a + nx]) && Number.isFinite(values[a + nx + 1]))) {
    return null;
  }
  return { z: cellZ(values, nx, i, j, u - i, v - j), i, j, nearest: { i: Math.round(u), j: Math.round(v) } };
}
