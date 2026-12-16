/**
 * Layers between the widget and Python: surfaces and remote points sent to the kernel, and
 * surfaces received from it. Everything received is checked before it reaches the scene.
 */
import type { Surface } from '../data/dataset';
import { checkGeometry, surfaceFromGrid, type GridGeometry } from '../data/gridSurface';

export { MAX_SURFACE_NODES } from '../data/gridSurface';
import type { PointCloudData } from '../scene/pointCloud';

/**
 * Largest message part sent to the kernel. Jupyter Server keeps Tornado's 10 MiB limit on
 * messages from the browser, so large layers go in several parts.
 */
export const PART_BYTES = 4 * 1024 * 1024;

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

/** A surface sent by Python, checked as untrusted input. Values are row-major from ymin, NaN when empty. */
export function surfaceFromMessage(msg: Record<string, unknown>, buffers: DataView[]): Surface {
  const s = msg.surface;
  const g = msg.grid;
  if (!isObject(s) || !isObject(g)) throw new Error('surface: missing surface or grid');
  const id = typeof s.id === 'string' ? s.id : '?';
  const { nx, ny } = checkGeometry(id, g);
  const buf = buffers[0];
  if (!buf || buf.byteLength !== 4 * nx * ny) throw new Error(`surface ${id}: expected ${nx * ny} float32 values`);
  const values = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
  return surfaceFromGrid(s as { id: unknown; label: unknown; color: unknown }, g, values);
}
