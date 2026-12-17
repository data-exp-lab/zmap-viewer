import type { Feature, FeatureCollection, GeoJsonProperties, MultiLineString, Point, Polygon, Position } from 'geojson';
import type { SceneTransform } from './crs';
import { validateSelection, type Selection } from '../model/selection';

/**
 * GeoJSON in and out. GeoJSON is WGS84 lon/lat (RFC 7946), so the scene transform is the only CRS
 * step. Imported shapes are lon/lat lines and points: project them with `projectLines` and drape
 * them with `drapeLines` (src/scene/boundaries/drape.ts) to follow a surface, as the state and
 * county lines do. Exported elevations are metres from the dataset's own vertical datum, not the
 * WGS84 ellipsoid RFC 7946 assumes; each feature says so in its properties.
 */
export type LonLat = [number, number];

export interface GeoJsonShapes {
  /** LineStrings, and every Polygon ring as a closed line. */
  lines: LonLat[][];
  /** Polygons as rings, outer ring first. */
  polygons: LonLat[][][];
  points: LonLat[];
}

export const MAX_GEOJSON_BYTES = 50 * 1024 * 1024;
export const MAX_GEOJSON_VERTICES = 2_000_000;
export const FEET_TO_METERS = 0.3048;
/** What every exported feature says about its third coordinate. */
export const Z_PROPERTIES = { z_unit: 'm', z_reference: 'dataset vertical datum, not the WGS84 ellipsoid' } as const;
const MAX_NESTING = 8;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** Parses GeoJSON text from an untrusted file; see {@link readGeoJson}. */
export function parseGeoJson(text: string, maxVertices = MAX_GEOJSON_VERTICES): GeoJsonShapes {
  if (text.length > MAX_GEOJSON_BYTES) throw new Error(`geojson: larger than ${MAX_GEOJSON_BYTES} bytes`);
  return readGeoJson(JSON.parse(text), maxVertices);
}

/**
 * The shapes in untrusted GeoJSON (a FeatureCollection, Feature or geometry). Only geometry is
 * kept: properties, ids and foreign members are dropped, and a third coordinate is ignored, since
 * draping gives height. Throws on anything malformed or out of range.
 */
export function readGeoJson(raw: unknown, maxVertices = MAX_GEOJSON_VERTICES): GeoJsonShapes {
  const shapes: GeoJsonShapes = { lines: [], polygons: [], points: [] };
  let vertices = 0;

  const position = (p: unknown): LonLat => {
    if (++vertices > maxVertices) throw new Error(`geojson: more than ${maxVertices} vertices`);
    if (!Array.isArray(p) || p.length < 2) throw new Error('geojson: a position must be [lon, lat]');
    const [lon, lat] = p as unknown[];
    if (typeof lon !== 'number' || typeof lat !== 'number' || !(Math.abs(lon) <= 180 && Math.abs(lat) <= 90)) {
      throw new Error('geojson: lon/lat out of range');
    }
    return [lon, lat];
  };
  const list = (x: unknown, what: string): unknown[] => {
    if (!Array.isArray(x)) throw new Error(`geojson: ${what} must be an array`);
    return x;
  };
  const line = (x: unknown, min: number): LonLat[] => {
    const l = list(x, 'coordinates').map(position);
    if (l.length < min) throw new Error(`geojson: a line needs ${min} positions`);
    return l;
  };
  const polygon = (x: unknown): void => {
    const rings = list(x, 'coordinates').map((r) => {
      const ring = line(r, 3);
      const [a, b] = [ring[0], ring[ring.length - 1]];
      if (a[0] !== b[0] || a[1] !== b[1]) ring.push([...a]);
      return ring;
    });
    if (!rings.length) return;
    shapes.polygons.push(rings);
    shapes.lines.push(...rings);
  };
  const geometry = (g: unknown, depth: number): void => {
    if (g === null) return;
    if (!isObject(g)) throw new Error('geojson: geometry must be an object');
    const c = g.coordinates;
    switch (g.type) {
      case 'Point':
        shapes.points.push(position(c));
        return;
      case 'MultiPoint':
        shapes.points.push(...list(c, 'coordinates').map(position));
        return;
      case 'LineString':
        shapes.lines.push(line(c, 2));
        return;
      case 'MultiLineString':
        for (const l of list(c, 'coordinates')) shapes.lines.push(line(l, 2));
        return;
      case 'Polygon':
        polygon(c);
        return;
      case 'MultiPolygon':
        for (const p of list(c, 'coordinates')) polygon(p);
        return;
      case 'GeometryCollection':
        if (depth >= MAX_NESTING) throw new Error('geojson: geometry collections nested too deep');
        for (const child of list(g.geometries, 'geometries')) geometry(child, depth + 1);
        return;
      default:
        throw new Error(`geojson: unknown geometry type ${JSON.stringify(String(g.type)).slice(0, 40)}`);
    }
  };
  const feature = (f: unknown): void => {
    if (!isObject(f) || f.type !== 'Feature') throw new Error('geojson: expected a Feature');
    geometry(f.geometry, 0);
  };

  if (!isObject(raw)) throw new Error('geojson: not an object');
  if (raw.type === 'FeatureCollection') for (const f of list(raw.features, 'features')) feature(f);
  else if (raw.type === 'Feature') feature(raw);
  else geometry(raw, 0);
  return shapes;
}

type ToLonLat = Pick<SceneTransform, 'sceneToLonLatBatch'>;
type FromLonLat = Pick<SceneTransform, 'lonLatToSceneBatch'>;

/** About 1 cm. */
const round = (v: number, digits: number): number => Number(v.toFixed(digits));

/**
 * Scene lines (x, y, and optionally z in feet) as one MultiLineString feature in lon/lat, z in
 * metres. A point the transform cannot map splits its line there.
 */
export function linesFeature(
  lines: readonly (readonly (readonly number[])[])[],
  transform: ToLonLat,
  properties: GeoJsonProperties = {},
): Feature<MultiLineString> {
  const n = lines.reduce((s, l) => s + l.length, 0);
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  let k = 0;
  for (const l of lines) for (const p of l) (xs[k] = p[0]), (ys[k++] = p[1]);
  transform.sceneToLonLatBatch(xs, ys);
  const out: Position[][] = [];
  let has3d = false;
  k = 0;
  for (const l of lines) {
    let piece: Position[] = [];
    for (const p of l) {
      const [lon, lat] = [xs[k], ys[k++]];
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
        if (piece.length >= 2) out.push(piece);
        piece = [];
        continue;
      }
      const pos = [round(lon, 7), round(lat, 7)];
      if (p.length > 2 && Number.isFinite(p[2])) {
        pos.push(round(p[2] * FEET_TO_METERS, 3));
        has3d = true;
      }
      piece.push(pos);
    }
    if (piece.length >= 2) out.push(piece);
  }
  return {
    type: 'Feature',
    geometry: { type: 'MultiLineString', coordinates: out },
    properties: has3d ? { ...properties, ...Z_PROPERTIES } : { ...properties },
  };
}

/** Output of `drapeLines` (origin subtracted, z in feet) as scene polylines with z, for {@link linesFeature}. */
export function drapedPolylines(
  draped: { points: Float32Array; lines: Uint32Array },
  origin: readonly [number, number, number] = [0, 0, 0],
): number[][][] {
  const { points, lines } = draped;
  const out: number[][][] = [];
  for (let c = 0; c < lines.length; c += lines[c] + 1) {
    const line: number[][] = [];
    for (let k = 1; k <= lines[c]; k++) {
      const p = lines[c + k];
      line.push([points[3 * p] + origin[0], points[3 * p + 1] + origin[1], points[3 * p + 2] + origin[2]]);
    }
    out.push(line);
  }
  return out;
}

/** Contours (from `contourGrid`) as a FeatureCollection, one feature per level. */
export function contoursToGeoJson(
  contours: readonly { level: number; lines: readonly (readonly number[])[][] }[],
  transform: ToLonLat,
  properties: GeoJsonProperties = {},
): FeatureCollection<MultiLineString> {
  return {
    type: 'FeatureCollection',
    features: contours
      .filter((c) => c.lines.length)
      .map((c) => linesFeature(c.lines, transform, { ...properties, elevation_ft: c.level, elevation_m: round(c.level * FEET_TO_METERS, 3) })),
  };
}

/** A box edge in the scene CRS is curved in lon/lat: each edge is sampled this many times. */
const BOX_EDGE_SAMPLES = 16;

/** A selection as a lon/lat Point or Polygon feature. */
export function selectionToGeoJson(s: Selection, transform: ToLonLat): Feature<Point | Polygon> {
  let ring: [number, number][];
  if (s.kind === 'point') ring = [[s.x, s.y]];
  else if (s.kind === 'polygon') ring = [...s.ring, s.ring[0]];
  else {
    const corners: [number, number][] = [[s.xmin, s.ymin], [s.xmax, s.ymin], [s.xmax, s.ymax], [s.xmin, s.ymax]];
    ring = [];
    for (let e = 0; e < 4; e++) {
      const [a, b] = [corners[e], corners[(e + 1) % 4]];
      for (let t = 0; t < BOX_EDGE_SAMPLES; t++) {
        const f = t / BOX_EDGE_SAMPLES;
        ring.push([a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])]);
      }
    }
    ring.push(corners[0]);
  }
  const xs = Float64Array.from(ring, (p) => p[0]);
  const ys = Float64Array.from(ring, (p) => p[1]);
  transform.sceneToLonLatBatch(xs, ys);
  const coords = ring.map((_, k) => [round(xs[k], 7), round(ys[k], 7)]);
  if (coords.some(([lon, lat]) => !Number.isFinite(lon) || !Number.isFinite(lat))) throw new Error('geojson: selection is outside the CRS');
  const geometry: Point | Polygon = s.kind === 'point' ? { type: 'Point', coordinates: coords[0] } : { type: 'Polygon', coordinates: [coords] };
  return { type: 'Feature', geometry, properties: { selection: s.kind } };
}

/**
 * A selection from imported shapes: the first polygon's outer ring (holes are dropped), else the
 * first point. Checked by `validateSelection`, so its vertex limit applies.
 */
export function selectionFromGeoJson(shapes: GeoJsonShapes, transform: FromLonLat): Selection | null {
  const lonLat = shapes.polygons[0]?.[0] ?? (shapes.points[0] ? [shapes.points[0]] : null);
  if (!lonLat) return null;
  const xs = Float64Array.from(lonLat, (p) => p[0]);
  const ys = Float64Array.from(lonLat, (p) => p[1]);
  transform.lonLatToSceneBatch(xs, ys);
  const pts = lonLat.map((_, k): [number, number] => [xs[k], ys[k]]);
  if (shapes.polygons.length) return validateSelection({ kind: 'polygon', ring: pts.slice(0, -1) });
  return validateSelection({ kind: 'point', x: pts[0][0], y: pts[0][1] });
}
