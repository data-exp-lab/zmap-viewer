/**
 * Whether a footprint meets a query region, for catalogs filtered here (static STAC files) rather
 * than by a server. Planar in lon/lat, as STAC APIs commonly compute it; footprints that cross
 * the antimeridian are not handled.
 */
import type { Position } from 'geojson';
import type { Footprint, LonLatBox, Region } from './types.ts';

type Ring = Position[];

function polygons(g: Footprint | Region): Ring[][] {
  if (g.type === 'Point') return [];
  return g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
}

export function boxesMeet(a: LonLatBox, b: LonLatBox): boolean {
  return a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
}

/** Even-odd: inside the outer ring and not inside a hole. */
function inPolygon(rings: Ring[], [x, y]: Position): boolean {
  let inside = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i];
      const [xj, yj] = r[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

function orient(a: Position, b: Position, c: Position): number {
  return Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
}

function onSegment(a: Position, b: Position, p: Position): boolean {
  return Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1]);
}

function segmentsMeet(p1: Position, p2: Position, q1: Position, q2: Position): boolean {
  const [o1, o2, o3, o4] = [orient(p1, p2, q1), orient(p1, p2, q2), orient(q1, q2, p1), orient(q1, q2, p2)];
  if (o1 !== o2 && o3 !== o4) return true;
  return (o1 === 0 && onSegment(p1, p2, q1)) || (o2 === 0 && onSegment(p1, p2, q2)) || (o3 === 0 && onSegment(q1, q2, p1)) || (o4 === 0 && onSegment(q1, q2, p2));
}

function edgesMeet(a: Ring[], b: Ring[]): boolean {
  for (const ra of a) {
    for (let i = 1; i < ra.length; i++) {
      for (const rb of b) for (let j = 1; j < rb.length; j++) if (segmentsMeet(ra[i - 1], ra[i], rb[j - 1], rb[j])) return true;
    }
  }
  return false;
}

function polygonsMeet(a: Ring[], b: Ring[]): boolean {
  return inPolygon(b, a[0][0]) || inPolygon(a, b[0][0]) || edgesMeet(a, b);
}

/** Whether `footprint` and `region` share any point (touching counts). */
export function intersects(footprint: Footprint, footprintBox: LonLatBox, region: Region, regionBox: LonLatBox): boolean {
  if (!boxesMeet(footprintBox, regionBox)) return false;
  if (region.type === 'Point') {
    if (footprint.type === 'Point') return footprint.coordinates[0] === region.coordinates[0] && footprint.coordinates[1] === region.coordinates[1];
    return polygons(footprint).some((p) => inPolygon(p, region.coordinates) || edgesMeet(p, [[region.coordinates, region.coordinates]]));
  }
  const r = region.coordinates;
  if (footprint.type === 'Point') return inPolygon(r, footprint.coordinates) || edgesMeet(r, [[footprint.coordinates, footprint.coordinates]]);
  return polygons(footprint).some((p) => polygonsMeet(p, r));
}
