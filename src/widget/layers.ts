/**
 * Layers between the widget and Python: layers sent to the kernel, and layers received from it.
 * Everything received is checked before it reaches the scene. See docs/widget-protocol.md.
 */
import type { LayerData, LayerInfo } from '../data/layerData';
import { gridStats, type RegularGrid } from '../data/grid';
import type { Line2 } from '../scene/boundaries/drape';

/** Largest surface accepted from Python, in grid nodes (100 MB of Float32). */
export const MAX_SURFACE_NODES = 25_000_000;
/** Largest point layer accepted from Python. */
export const MAX_POINTS = 20_000_000;
/** Most line vertices accepted from Python, over all lines of a layer. */
export const MAX_LINE_VERTICES = 5_000_000;
/** Most lines in one layer. */
export const MAX_LINES = 1_000_000;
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

/** A layer as sent to Python: metadata, and one typed array that goes as the message's buffer. */
export type WireLayer =
  | { kind: 'surface'; id: string; label: string; color: string; grid: GridGeometry; values: Float32Array }
  /** Points as xyz triples with `origin` subtracted (scene units, z in feet). */
  | { kind: 'points'; id: string; label: string; attribution: string; origin: [number, number, number]; values: Float32Array }
  /** Lines in scene x/y: `counts` vertices per line, `values` the x, y pairs of all of them in order. */
  | { kind: 'lines'; id: string; label: string; counts: number[]; values: Float64Array };

/** The layer's data as Python receives it, or null for kinds that are not sent (images, holes). */
export function wireLayer(info: LayerInfo, data: LayerData): WireLayer | null {
  const { id, label } = info;
  switch (data.kind) {
    case 'surface': {
      const { nx, ny, xmin, ymin, dx, dy, values } = data.grid;
      return { kind: 'surface', id, label, color: info.color ?? '#9a9a9a', grid: { nx, ny, xmin, ymin, dx, dy }, values };
    }
    case 'points':
      return { kind: 'points', id, label, attribution: info.attribution ?? '', origin: [...data.points.origin], values: data.points.positions };
    case 'lines': {
      const counts = data.lines.map((l) => l.length);
      const values = new Float64Array(2 * counts.reduce((a, b) => a + b, 0));
      let k = 0;
      for (const line of data.lines) for (const [x, y] of line) (values[k++] = x), (values[k++] = y);
      return { kind: 'lines', id, label, counts, values };
    }
    default:
      return null;
  }
}

export interface LayerPart {
  meta: Record<string, unknown>;
  buffer: ArrayBuffer;
}

/** The layer as messages of at most {@link PART_BYTES} each; `part` and `parts` let Python join them. */
export function layerParts(request: number, layer: WireLayer): LayerPart[] {
  const { values, ...rest } = layer;
  const bytes = new Uint8Array(values.buffer, values.byteOffset, values.byteLength);
  const dtype = values instanceof Float64Array ? 'float64' : 'float32';
  const parts = Math.max(1, Math.ceil(bytes.byteLength / PART_BYTES));
  return Array.from({ length: parts }, (_, part) => ({
    meta: { type: 'layer', request, part, parts, dtype, ...rest },
    buffer: bytes.slice(part * PART_BYTES, (part + 1) * PART_BYTES).buffer,
  }));
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** A copy of a buffer's bytes as `count` values of one type, or an error naming the layer. */
function typed<T extends Float32Array | Float64Array>(
  buf: DataView | undefined,
  Type: { new (b: ArrayBuffer): T; BYTES_PER_ELEMENT: number },
  count: number,
  what: string,
): T {
  if (!buf || buf.byteLength !== Type.BYTES_PER_ELEMENT * count) throw new Error(`${what}: expected ${count} ${Type.BYTES_PER_ELEMENT === 8 ? 'float64' : 'float32'} values`);
  return new Type(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
}

/** A layer sent by Python with `putLayer`, checked as untrusted input. */
export function layerFromMessage(msg: Record<string, unknown>, buffers: DataView[]): { info: Omit<LayerInfo, 'origin'>; data: LayerData } {
  const layer = msg.layer;
  if (!isObject(layer)) throw new Error('putLayer: missing layer');
  const { id, label, kind } = layer;
  if (typeof id !== 'string' || !ID.test(id) || id.length > 200) throw new Error('putLayer: id must be [a-z0-9_]+');
  if (typeof label !== 'string' || label.length === 0 || label.length > 200) throw new Error(`layer ${id}: label must be 1 to 200 characters`);
  const what = `layer ${id}`;
  switch (kind) {
    case 'surface': {
      const { color } = layer;
      if (typeof color !== 'string' || !COLOR.test(color)) throw new Error(`${what}: color must be #rrggbb`);
      const grid = gridFromMessage(msg.grid, buffers[0], what);
      return { info: { id, label, kind, color }, data: { kind, grid } };
    }
    case 'points': {
      const origin = msg.origin;
      if (!Array.isArray(origin) || origin.length !== 3 || !origin.every(finite)) throw new Error(`${what}: origin must be three finite numbers`);
      const n = msg.count;
      if (!Number.isInteger(n) || (n as number) < 1 || (n as number) > MAX_POINTS) throw new Error(`${what}: count must be 1 to ${MAX_POINTS}`);
      const positions = typed(buffers[0], Float32Array, 3 * (n as number), what);
      const elevations = typed(buffers[1], Float32Array, n as number, `${what} elevations`);
      if (!positions.every(Number.isFinite) || !elevations.every(Number.isFinite)) throw new Error(`${what}: positions and elevations must be finite`);
      return { info: { id, label, kind }, data: { kind, points: { origin: origin as [number, number, number], positions, elevations } } };
    }
    case 'lines': {
      const { coordinates, counts } = msg;
      if (coordinates !== 'lonlat' && coordinates !== 'scene') throw new Error(`${what}: coordinates must be "lonlat" or "scene"`);
      if (!Array.isArray(counts) || counts.length === 0 || counts.length > MAX_LINES) throw new Error(`${what}: counts must list 1 to ${MAX_LINES} lines`);
      if (!counts.every((c) => Number.isInteger(c) && c >= 2)) throw new Error(`${what}: each line needs at least 2 vertices`);
      const total = (counts as number[]).reduce((a, b) => a + b, 0);
      if (total > MAX_LINE_VERTICES) throw new Error(`${what}: more than ${MAX_LINE_VERTICES} vertices`);
      const xy = typed(buffers[0], Float64Array, 2 * total, what);
      if (!xy.every(Number.isFinite)) throw new Error(`${what}: coordinates must be finite`);
      const lines: Line2[] = [];
      let k = 0;
      for (const c of counts as number[]) {
        const line: Line2 = [];
        for (let i = 0; i < c; i++, k += 2) line.push([xy[k], xy[k + 1]]);
        lines.push(line);
      }
      return { info: { id, label, kind }, data: { kind, lines, coordinates } };
    }
    default:
      throw new Error(`${what}: kind must be surface, points or lines`);
  }
}

/** A grid's geometry and values (row-major from ymin, NaN or non-finite when empty). */
function gridFromMessage(g: unknown, buf: DataView | undefined, what: string): RegularGrid {
  if (!isObject(g)) throw new Error(`${what}: missing grid`);
  const { nx, ny, xmin, ymin, dx, dy } = g;
  if (!Number.isInteger(nx) || !Number.isInteger(ny) || (nx as number) < 2 || (ny as number) < 2) {
    throw new Error(`${what}: nx and ny must be integers of at least 2`);
  }
  const n = (nx as number) * (ny as number);
  if (n > MAX_SURFACE_NODES) throw new Error(`${what}: more than ${MAX_SURFACE_NODES} nodes`);
  if (!finite(xmin) || !finite(ymin) || !finite(dx) || !finite(dy) || dx <= 0 || dy <= 0) {
    throw new Error(`${what}: xmin and ymin must be finite and dx and dy positive`);
  }
  const values = typed(buf, Float32Array, n, what);
  for (let k = 0; k < n; k++) if (!Number.isFinite(values[k])) values[k] = NaN;
  if (gridStats({ values }).nullCount === n) throw new Error(`${what}: every node is empty`);
  return { nx: nx as number, ny: ny as number, xmin, ymin, dx, dy, values };
}
