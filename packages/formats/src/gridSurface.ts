/** Grids from values made elsewhere (Python in a notebook or in the page), checked before they reach the scene. */
import { gridStats, type RegularGrid } from './grid.ts';

/** Largest surface accepted, in grid nodes (100 MB of Float32). */
export const MAX_SURFACE_NODES = 25_000_000;

export interface GridGeometry {
  nx: number;
  ny: number;
  xmin: number;
  ymin: number;
  dx: number;
  dy: number;
}

const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** Checks geometry given as untrusted input; `what` names the layer in errors. */
export function checkGeometry(what: string, g: Record<string, unknown>): GridGeometry {
  const { nx, ny, xmin, ymin, dx, dy } = g;
  if (!Number.isInteger(nx) || !Number.isInteger(ny) || (nx as number) < 2 || (ny as number) < 2) {
    throw new Error(`${what}: nx and ny must be integers of at least 2`);
  }
  if ((nx as number) * (ny as number) > MAX_SURFACE_NODES) throw new Error(`${what}: more than ${MAX_SURFACE_NODES} nodes`);
  if (!finite(xmin) || !finite(ymin) || !finite(dx) || !finite(dy) || dx <= 0 || dy <= 0) {
    throw new Error(`${what}: xmin and ymin must be finite and dx and dy positive`);
  }
  return { nx: nx as number, ny: ny as number, xmin, ymin, dx, dy };
}

/**
 * The grid for `values`: row-major from ymin, nx * ny of them, non-finite values empty. `values`
 * becomes the grid's own array (not copied), so pass one nothing else keeps.
 */
export function checkedGrid(what: string, geometry: Record<string, unknown>, values: Float32Array): RegularGrid {
  const g = checkGeometry(what, geometry);
  const n = g.nx * g.ny;
  if (values.length !== n) throw new Error(`${what}: expected ${n} values for ${g.nx} x ${g.ny}, got ${values.length}`);
  for (let k = 0; k < n; k++) if (!Number.isFinite(values[k])) values[k] = NaN;
  if (gridStats({ values }).nullCount === n) throw new Error(`${what}: every node is empty`);
  return { ...g, values };
}
