/**
 * An index of USGS 3DEP Entwine Point Tile (EPT) projects: names, URLs, years and simplified
 * boundaries, built from the USGS boundaries GeoJSON with {@link toProjectEntry}.
 */
import proj4 from 'proj4';

export const MAX_RING_VERTICES = 64;

/** Boundary detail finer than this (degrees, about 10 m) is dropped even from rings within the vertex limit. */
const SIMPLIFY_TOLERANCE = 1e-4;

type Position = number[];
export type Ring = Position[];

/** [xmin, ymin, xmax, ymax] */
export type ProjectBbox = [number, number, number, number];

export interface EptProject {
  name: string;
  eptUrl: string;
  points: number;
  /** Parsed from the name; null if the name carries no year. */
  year: number | null;
  bbox3857: ProjectBbox;
  bboxLonLat: ProjectBbox;
  /** MultiPolygon coordinates in lon/lat, simplified, so it may cut slightly inside the true boundary. */
  polygon: Ring[][];
}

export interface BoundaryFeature {
  properties: { name: string; url: string; count: number };
  geometry: { type: 'Polygon'; coordinates: Ring[] } | { type: 'MultiPolygon'; coordinates: Ring[][] };
}

/** From a trailing `_2021`, `_D23` or `_2012-2014` (the later year). */
export function parseProjectYear(name: string): number | null {
  const match = /_(?:(?:20\d{2}-)?(20\d{2})|D(\d{2}))$/.exec(name);
  if (!match) return null;
  return match[1] ? Number(match[1]) : 2000 + Number(match[2]);
}

function segmentDistance([px, py]: Position, [ax, ay]: Position, [bx, by]: Position): number {
  const dx = bx - ax;
  const dy = by - ay;
  const length2 = dx * dx + dy * dy;
  const t = length2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length2)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/**
 * Douglas-Peucker with a vertex budget: the most significant vertices are added first, until the
 * ring has `maxVertices` positions (closing one included) or the rest are within `tolerance`.
 * A ring keeps at least a triangle, whatever the tolerance.
 */
export function simplifyRing(ring: Ring, maxVertices = MAX_RING_VERTICES, tolerance = SIMPLIFY_TOLERANCE): Ring {
  const last = ring.length - 1;
  if (last < 4) return ring;

  const farthest = (from: number, to: number) => {
    let index = -1;
    let distance = -1;
    for (let i = from + 1; i < to; i++) {
      const d = segmentDistance(ring[i], ring[from], ring[to]);
      if (d > distance) {
        index = i;
        distance = d;
      }
    }
    return { from, to, index, distance };
  };

  // The ends of a closed ring coincide, so the first split is at the vertex farthest from them.
  const first = farthest(0, last);
  const kept = [0, first.index, last];
  const segments = [farthest(0, first.index), farthest(first.index, last)];
  while (kept.length < maxVertices) {
    let best = 0;
    for (let i = 1; i < segments.length; i++) {
      if (segments[i].distance > segments[best].distance) best = i;
    }
    const { from, to, index, distance } = segments[best];
    if (index < 0 || (distance <= tolerance && kept.length >= 4)) break;
    kept.push(index);
    segments.splice(best, 1, farthest(from, index), farthest(index, to));
  }
  return kept.sort((a, b) => a - b).map((i) => ring[i]);
}

const round = (value: number): number => Math.round(value * 1e5) / 1e5;

export function toProjectEntry({ properties, geometry }: BoundaryFeature): EptProject {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;

  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const rings of polygons) {
    for (const [lon, lat] of rings[0]) {
      west = Math.min(west, lon);
      south = Math.min(south, lat);
      east = Math.max(east, lon);
      north = Math.max(north, lat);
    }
  }
  const bboxLonLat: ProjectBbox = [
    Math.floor(west * 1e5) / 1e5,
    Math.floor(south * 1e5) / 1e5,
    Math.ceil(east * 1e5) / 1e5,
    Math.ceil(north * 1e5) / 1e5,
  ];
  const [xmin, ymin] = proj4('EPSG:3857').forward([bboxLonLat[0], bboxLonLat[1]]);
  const [xmax, ymax] = proj4('EPSG:3857').forward([bboxLonLat[2], bboxLonLat[3]]);

  return {
    name: properties.name,
    eptUrl: properties.url,
    points: properties.count,
    year: parseProjectYear(properties.name),
    bbox3857: [Math.floor(xmin), Math.floor(ymin), Math.ceil(xmax), Math.ceil(ymax)],
    bboxLonLat,
    polygon: polygons.map((rings) =>
      rings.map((ring) => simplifyRing(ring).map(([lon, lat]) => [round(lon), round(lat)])),
    ),
  };
}
