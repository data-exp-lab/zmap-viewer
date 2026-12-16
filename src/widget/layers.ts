/**
 * Layers between the widget and Python: surfaces and remote points sent to the kernel, and
 * surfaces received from it. Everything received is checked before it reaches the scene.
 */
import { gridStats, type Surface } from '../data/dataset';
import type { PointCloudData } from '../scene/pointCloud';

/** Largest surface accepted from Python, in grid nodes (100 MB of Float32). */
export const MAX_SURFACE_NODES = 25_000_000;
/**
 * Largest message part sent to the kernel. Jupyter Server keeps Tornado's 10 MiB limit on
 * messages from the browser, so large layers go in several parts.
 */
export const PART_BYTES = 4 * 1024 * 1024;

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

/** What Python asked for: a surface's grid, or a remote layer's latest points. */
export type LayerData =
  | { kind: 'surface'; id: string; label: string; color: string; grid: GridGeometry; values: Float32Array }
  | { kind: 'points'; id: string; label: string; attribution: string; origin: [number, number, number]; positions: Float32Array };

export function surfaceData(s: Surface): LayerData {
  const { nx, ny, xmin, ymin, dx, dy, values } = s.grid;
  return { kind: 'surface', id: s.id, label: s.label, color: s.color, grid: { nx, ny, xmin, ymin, dx, dy }, values };
}

export function pointsData(id: string, label: string, attribution: string, data: PointCloudData): LayerData {
  return { kind: 'points', id, label, attribution, origin: [...data.origin], positions: data.positions };
}

export interface LayerPart {
  meta: Record<string, unknown>;
  buffer: ArrayBuffer;
}

/** The layer as messages of at most {@link PART_BYTES} each; `part` and `parts` let Python join them. */
export function layerParts(request: number, layer: LayerData): LayerPart[] {
  const array = layer.kind === 'surface' ? layer.values : layer.positions;
  const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
  const { values: _v, positions: _p, ...rest } = layer as LayerData & { values?: unknown; positions?: unknown };
  const parts = Math.max(1, Math.ceil(bytes.byteLength / PART_BYTES));
  return Array.from({ length: parts }, (_, part) => ({
    meta: { type: 'layer', request, part, parts, dtype: 'float32', ...rest },
    buffer: bytes.slice(part * PART_BYTES, (part + 1) * PART_BYTES).buffer,
  }));
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** A surface sent by Python, checked as untrusted input. Values are row-major from ymin, NaN when empty. */
export function surfaceFromMessage(msg: Record<string, unknown>, buffers: DataView[]): Surface {
  const s = msg.surface;
  const g = msg.grid;
  if (!isObject(s) || !isObject(g)) throw new Error('surface: missing surface or grid');
  const { id, label, color } = s;
  if (typeof id !== 'string' || !ID.test(id)) throw new Error('surface: id must be [a-z0-9_]+');
  if (typeof label !== 'string' || label.length === 0 || label.length > 200) throw new Error(`surface ${id}: label must be 1 to 200 characters`);
  if (typeof color !== 'string' || !COLOR.test(color)) throw new Error(`surface ${id}: color must be #rrggbb`);
  const { nx, ny, xmin, ymin, dx, dy } = g;
  if (!Number.isInteger(nx) || !Number.isInteger(ny) || (nx as number) < 2 || (ny as number) < 2) {
    throw new Error(`surface ${id}: nx and ny must be integers of at least 2`);
  }
  if ((nx as number) * (ny as number) > MAX_SURFACE_NODES) throw new Error(`surface ${id}: more than ${MAX_SURFACE_NODES} nodes`);
  if (!finite(xmin) || !finite(ymin) || !finite(dx) || !finite(dy) || dx <= 0 || dy <= 0) {
    throw new Error(`surface ${id}: xmin and ymin must be finite and dx and dy positive`);
  }
  const n = (nx as number) * (ny as number);
  const buf = buffers[0];
  if (!buf || buf.byteLength !== 4 * n) throw new Error(`surface ${id}: expected ${n} float32 values`);
  const values = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
  for (let k = 0; k < n; k++) if (!Number.isFinite(values[k])) values[k] = NaN;
  const grid = {
    name: id,
    fieldWidth: 0,
    nullValue: NaN,
    nx: nx as number,
    ny: ny as number,
    xmin,
    ymin,
    dx,
    dy,
    xmax: xmin + dx * ((nx as number) - 1),
    ymax: ymin + dy * ((ny as number) - 1),
    values,
  };
  const stats = gridStats(grid);
  if (stats.nullCount === n) throw new Error(`surface ${id}: every node is empty`);
  return { id, label, color, grid, ...stats };
}
