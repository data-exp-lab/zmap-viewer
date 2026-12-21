/**
 * Hole paths: straight lines between stations, measured along the hole. Offsets are east, north
 * and down from the collar, in the units of the depths.
 */
import type { Hole, HoleStation } from './holes.ts';

export type HoleOffset = [east: number, north: number, down: number];

/** Where a hole heads from `from` (a measured depth) to the next direction's `from`. */
export interface HoleDirection {
  from: number;
  /** Degrees clockwise from grid north. */
  azimuth: number;
  /** Degrees from horizontal, negative downward: -90 is straight down. */
  inclination: number;
}

const RADIANS = Math.PI / 180;

/** East, north and down per unit of measured depth. */
function unitVector({ azimuth, inclination }: HoleDirection): HoleOffset {
  // Exact, so that vertical holes compare as vertical whatever their azimuth.
  if (Math.abs(inclination) === 90) return [0, 0, inclination < 0 ? 1 : -1];
  const across = Math.cos(inclination * RADIANS);
  return [across * Math.sin(azimuth * RADIANS), across * Math.cos(azimuth * RADIANS), -Math.sin(inclination * RADIANS)];
}

/**
 * The path of a hole `depth` deep from its directions, sorted by `from`. The first also applies
 * from the collar down to it, and the last to the end of the hole. Undefined when the hole is
 * vertical throughout.
 */
export function pathFromDirections(directions: readonly HoleDirection[], depth: number): HoleStation[] | undefined {
  const path: HoleStation[] = [{ depth: 0, east: 0, north: 0, down: 0 }];
  let heading: HoleOffset | undefined;
  let vertical = true;
  directions.forEach((direction, k) => {
    const last = path[path.length - 1];
    const next = directions[k + 1];
    // The last direction needs a length of its own for the path to carry it on.
    const end = next ? next.from : Math.max(depth, last.depth + 1);
    const length = end - last.depth;
    if (!(length > 0)) return;
    const v = unitVector(direction);
    if (v[0] !== 0 || v[1] !== 0 || v[2] !== 1) vertical = false;
    const station = { depth: end, east: last.east + v[0] * length, north: last.north + v[1] * length, down: last.down + v[2] * length };
    if (heading && v.every((c, i) => c === heading![i])) path[path.length - 1] = station;
    else path.push(station);
    heading = v;
  });
  return vertical ? undefined : path;
}

/** The offset from the collar at a measured depth; past the last station the hole keeps its last direction. */
export function holeOffsetAt(hole: Pick<Hole, 'path'>, depth: number): HoleOffset {
  const { path } = hole;
  if (!path || path.length < 2) return [0, 0, depth];
  let lo = 1;
  let hi = path.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (path[mid].depth < depth) lo = mid + 1;
    else hi = mid;
  }
  const a = path[lo - 1];
  const b = path[lo];
  const t = (depth - a.depth) / (b.depth - a.depth);
  return [a.east + t * (b.east - a.east), a.north + t * (b.north - a.north), a.down + t * (b.down - a.down)];
}

/** The offsets along a hole from depth `from` down to depth `to`, with every bend between them. */
export function holePolyline(hole: Pick<Hole, 'path'>, from: number, to: number): HoleOffset[] {
  // The first station is the collar and the last only marks the last direction: neither is a bend.
  const bends = (hole.path ?? []).slice(1, -1).filter((s) => s.depth > from && s.depth < to);
  return [holeOffsetAt(hole, from), ...bends.map((s): HoleOffset => [s.east, s.north, s.down]), holeOffsetAt(hole, to)];
}
