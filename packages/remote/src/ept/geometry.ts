/** Polygon tests shared by the planner and the worker. No dependencies, so the worker can load it. */
import type { Ring } from './index.ts';

function segmentsCross(a: number[], b: number[], c: number[], d: number[]): boolean {
  const side = (p: number[], q: number[], r: number[]) =>
    Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

/** Even-odd over all the rings, so a point in a hole is outside. */
export function contains(rings: Ring[], [x, y]: number[]): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i];
      const [bx, by] = ring[j];
      if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) inside = !inside;
    }
  }
  return inside;
}

/** Whether a simple ring overlaps a polygon given as an outer ring and its holes. */
export function ringIntersectsPolygon(ring: Ring, polygon: Ring[]): boolean {
  if (ring.some((p) => contains(polygon, p)) || polygon[0].some((p) => contains([ring], p))) return true;
  return ring.some((a, i) => {
    const b = ring[(i + 1) % ring.length];
    return polygon.some((other) => other.some((c, j) => segmentsCross(a, b, c, other[(j + 1) % other.length])));
  });
}
