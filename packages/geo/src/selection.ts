/**
 * What a person has selected, in the scene's projected CRS (x, y in its linear unit). Not in the
 * viewer document or the UI yet: when it is, it goes in the document (it is something a person
 * sets) and its schema, checked by {@link validateSelection}. See docs/data-types.md.
 */
export type Selection =
  /** A spot, as picked on a surface: masks take the nearest node or point. */
  | { kind: 'point'; x: number; y: number }
  | { kind: 'box'; xmin: number; ymin: number; xmax: number; ymax: number }
  /** A closed ring; the last vertex joins the first. Even-odd rule. */
  | { kind: 'polygon'; ring: [number, number][] };

/** Most polygon vertices, so a selection stays far below the document's 1 MB limit. */
export const MAX_RING_VERTICES = 10_000;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

function exactKeys(o: Record<string, unknown>, keys: string[]): void {
  const extra = Object.keys(o).filter((k) => !keys.includes(k));
  if (extra.length) throw new Error(`selection: unknown key ${JSON.stringify(extra[0])}`);
  for (const k of keys) if (!(k in o)) throw new Error(`selection: missing ${k}`);
}

/** Checks untrusted input (a view file, a peer, Python) and returns it as a Selection. */
export function validateSelection(raw: unknown): Selection {
  if (!isObject(raw)) throw new Error('selection: not an object');
  switch (raw.kind) {
    case 'point':
      exactKeys(raw, ['kind', 'x', 'y']);
      if (!finite(raw.x) || !finite(raw.y)) throw new Error('selection: x and y must be finite');
      return { kind: 'point', x: raw.x, y: raw.y };
    case 'box': {
      exactKeys(raw, ['kind', 'xmin', 'ymin', 'xmax', 'ymax']);
      const { xmin, ymin, xmax, ymax } = raw;
      if (![xmin, ymin, xmax, ymax].every(finite)) throw new Error('selection: box corners must be finite');
      if (!((xmin as number) < (xmax as number) && (ymin as number) < (ymax as number))) throw new Error('selection: box min must be below max');
      return { kind: 'box', xmin: xmin as number, ymin: ymin as number, xmax: xmax as number, ymax: ymax as number };
    }
    case 'polygon': {
      exactKeys(raw, ['kind', 'ring']);
      const ring = raw.ring;
      if (!Array.isArray(ring) || ring.length < 3 || ring.length > MAX_RING_VERTICES) {
        throw new Error(`selection: a polygon needs 3 to ${MAX_RING_VERTICES} vertices`);
      }
      return {
        kind: 'polygon',
        ring: ring.map((p) => {
          if (!Array.isArray(p) || p.length !== 2 || !finite(p[0]) || !finite(p[1])) throw new Error('selection: vertices are [x, y] pairs');
          return [p[0], p[1]] as [number, number];
        }),
      };
    }
    default:
      throw new Error(`selection: unknown kind ${JSON.stringify(raw.kind)}`);
  }
}
