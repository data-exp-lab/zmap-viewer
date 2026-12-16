/** A surface from values made elsewhere (Python in a notebook or in the page), checked before it reaches the scene. */
import { gridStats, type Surface } from './dataset';

/** Largest surface accepted, in grid nodes (100 MB of Float32). */
export const MAX_SURFACE_NODES = 25_000_000;

const ID = /^[a-z0-9_]+$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;

export interface GridGeometry {
  nx: number;
  ny: number;
  xmin: number;
  ymin: number;
  dx: number;
  dy: number;
}

const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** Checks geometry given as untrusted input. */
export function checkGeometry(id: string, g: Record<string, unknown>): GridGeometry {
  const { nx, ny, xmin, ymin, dx, dy } = g;
  if (!Number.isInteger(nx) || !Number.isInteger(ny) || (nx as number) < 2 || (ny as number) < 2) {
    throw new Error(`surface ${id}: nx and ny must be integers of at least 2`);
  }
  if ((nx as number) * (ny as number) > MAX_SURFACE_NODES) throw new Error(`surface ${id}: more than ${MAX_SURFACE_NODES} nodes`);
  if (!finite(xmin) || !finite(ymin) || !finite(dx) || !finite(dy) || dx <= 0 || dy <= 0) {
    throw new Error(`surface ${id}: xmin and ymin must be finite and dx and dy positive`);
  }
  return { nx: nx as number, ny: ny as number, xmin, ymin, dx, dy };
}

/**
 * The surface for `values`: row-major from ymin, nx * ny of them, non-finite values empty. `values`
 * becomes the surface's own array (not copied), so pass one nothing else keeps.
 */
export function surfaceFromGrid(
  meta: { id: unknown; label: unknown; color: unknown },
  geometry: Record<string, unknown>,
  values: Float32Array,
): Surface {
  const { id, label, color } = meta;
  if (typeof id !== 'string' || !ID.test(id)) throw new Error('surface: id must be [a-z0-9_]+');
  if (typeof label !== 'string' || label.length === 0 || label.length > 200) throw new Error(`surface ${id}: label must be 1 to 200 characters`);
  if (typeof color !== 'string' || !COLOR.test(color)) throw new Error(`surface ${id}: color must be #rrggbb`);
  const g = checkGeometry(id, geometry);
  const n = g.nx * g.ny;
  if (values.length !== n) throw new Error(`surface ${id}: expected ${n} values for ${g.nx} x ${g.ny}, got ${values.length}`);
  for (let k = 0; k < n; k++) if (!Number.isFinite(values[k])) values[k] = NaN;
  const grid = {
    name: id,
    fieldWidth: 0,
    nullValue: NaN,
    ...g,
    xmax: g.xmin + g.dx * (g.nx - 1),
    ymax: g.ymin + g.dy * (g.ny - 1),
    values,
  };
  const stats = gridStats(grid);
  if (stats.nullCount === n) throw new Error(`surface ${id}: every node is empty`);
  return { id, label, color, grid, ...stats };
}
