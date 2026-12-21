/**
 * Where a Girder item says its data is. The default convention is `meta.geo` (see
 * schemas/girder-item-meta.schema.json in the viewer), but servers differ, so the paths are a
 * mapping: each field is tried at its paths in order, and common shapes are accepted.
 */
import { footprintBox, KIND_PROPERTY, readFootprint, type Footprint, type LayerKind, type LonLatBox } from '@data-exp-lab/catalog';

export interface MetaMapping {
  /** GeoJSON in WGS84 lon/lat. */
  footprint: string[];
  /** `[west, south, east, north]`, or `{west, south, east, north}`, or `{xmin, ymin, xmax, ymax}` in degrees. */
  bbox: string[];
  kind: string[];
  datetime: string[];
  /** The data's own CRS, for display. */
  crs: string[];
}

export const DEFAULT_MAPPING: MetaMapping = {
  footprint: ['geo.footprint', 'geometry', 'footprint', 'geo.geometry'],
  bbox: ['geo.bbox', 'bbox', 'geo.lonLatBox'],
  kind: ['kind', KIND_PROPERTY, 'zmapviewer.kind'],
  datetime: ['datetime', 'geo.datetime'],
  crs: ['geo.crs', 'crs'],
};

export function mappingWith(over: Partial<MetaMapping> = {}): MetaMapping {
  return { ...DEFAULT_MAPPING, ...over };
}

export interface GeoMeta {
  footprint: Footprint;
  bbox: LonLatBox;
  kind?: LayerKind;
  datetime?: string;
  crs?: string;
}

const KINDS: readonly string[] = ['surface', 'points', 'lines', 'image', 'hole', 'mesh'];
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The value at a dotted path; a key that itself has a dot (`zmapviewer:kind`) is found too. */
export function at(meta: Record<string, unknown>, path: string): unknown {
  if (path in meta) return meta[path];
  let v: unknown = meta;
  for (const key of path.split('.')) {
    if (!isRecord(v)) return undefined;
    v = v[key];
  }
  return v;
}

function first<T>(meta: Record<string, unknown>, paths: readonly string[], read: (v: unknown) => T | null): T | null {
  for (const p of paths) {
    const v = at(meta, p);
    if (v === undefined || v === null) continue;
    const r = read(v);
    if (r !== null) return r;
  }
  return null;
}

export function readLonLatBox(v: unknown): LonLatBox | null {
  let b: unknown[] | null = null;
  if (Array.isArray(v) && v.length === 4) b = v;
  else if (isRecord(v)) {
    if ('west' in v) b = [v.west, v.south, v.east, v.north];
    else if ('xmin' in v) b = [v.xmin, v.ymin, v.xmax, v.ymax];
    else if ('minx' in v) b = [v.minx, v.miny, v.maxx, v.maxy];
  }
  if (!b || !b.every((x) => typeof x === 'number' && Number.isFinite(x))) return null;
  const [w, s, e, n] = b as number[];
  if (Math.abs(w) > 180 || Math.abs(e) > 180 || Math.abs(s) > 90 || Math.abs(n) > 90 || s > n) return null;
  return [w, s, e, n];
}

function boxPolygon([w, s, e, n]: LonLatBox): Footprint {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [w, s],
        [e, s],
        [e, n],
        [w, n],
        [w, s],
      ],
    ],
  };
}

/** The item's location, or null when its metadata gives none that can be read. */
export function readGeoMeta(meta: Record<string, unknown>, mapping: MetaMapping = DEFAULT_MAPPING): GeoMeta | null {
  const footprint = first(meta, mapping.footprint, (v) => {
    try {
      return readFootprint(v);
    } catch {
      return null;
    }
  });
  const bbox = first(meta, mapping.bbox, readLonLatBox);
  if (!footprint && !bbox) return null;
  const out: GeoMeta = footprint ? { footprint, bbox: footprintBox(footprint) } : { footprint: boxPolygon(bbox!), bbox: bbox! };
  const kind = first(meta, mapping.kind, (v) => (typeof v === 'string' && KINDS.includes(v) ? (v as LayerKind) : null));
  if (kind) out.kind = kind;
  const datetime = first(meta, mapping.datetime, (v) => (typeof v === 'string' && v.length <= 100 ? v : null));
  if (datetime) out.datetime = datetime;
  const crs = first(meta, mapping.crs, (v) => (typeof v === 'string' && v.length <= 20_000 ? v : null));
  if (crs) out.crs = crs;
  return out;
}

/** Metadata in the default convention, for items the viewer writes. */
export function geoMeta(footprint: Footprint, extra: { crs?: string; extent?: [number, number, number, number] } = {}): { geo: Record<string, unknown> } {
  return { geo: { footprint, bbox: footprintBox(footprint), ...extra } };
}
