/**
 * What part of a horizontal ground plane the camera sees. Scene x/y are in the projection's unit
 * and z is in feet times the vertical exaggeration; rays and `maxDistance` use those numbers as is.
 */
import type { Vec3 } from './layers';

export const DEFAULT_GROUND_FT = 600;

export interface CameraState {
  position: Vec3;
  focalPoint: Vec3;
  viewUp: Vec3;
  /** Vertical field of view, degrees. */
  viewAngle: number;
  parallelProjection: boolean;
  /** Half the viewport height in scene units, for parallel projection. */
  parallelScale: number;
}

export interface FootprintInput {
  camera: CameraState;
  viewport: { width: number; height: number };
  verticalExaggeration: number;
  /** Ground plane elevation, unscaled. */
  groundFt?: number;
  /**
   * Farthest a corner's ground point may be from the center's, scene units. Corners that see past
   * the horizon are put at this distance.
   */
  maxDistance: number;
  linearUnitMeters: number;
  /** [xmin, xmax, ymin, ymax], scene units: `polygon` is clipped to it. */
  domain?: Box;
}

/** [xmin, xmax, ymin, ymax] */
export type Box = [number, number, number, number];

export type Point2 = [number, number];

export interface Footprint {
  /** Bottom-left, bottom-right, top-right and top-left of the screen. */
  corners: [Point2, Point2, Point2, Point2];
  /** The ground in view: the corners' quadrilateral clipped to the domain. Empty when none of it is in the domain. */
  polygon: Point2[];
  /** Bounds of `polygon`, or of the corners when it is empty. */
  bbox: Box;
  center: Point2;
  /** Measured along the screen's horizontal at the center, so not stretched by tilt. */
  groundMetersPerPixel: number;
  /** True when a corner's ground point was capped at `maxDistance` from the center. */
  clipped: boolean;
  /**
   * The center of the screen does not see the ground. Nothing else is usable then: the corners
   * and center are the point under the camera, `polygon` is empty and `groundMetersPerPixel` is NaN.
   */
  missesGround: boolean;
}

function boundsOf(points: readonly Point2[]): Box {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
}

/** Sutherland–Hodgman clipping of a convex or simple polygon to a box. */
export function clipToBox(polygon: readonly Point2[], [xmin, xmax, ymin, ymax]: Box): Point2[] {
  const edges: [(p: Point2) => number, number][] = [
    [(p) => p[0] - xmin, 0],
    [(p) => xmax - p[0], 0],
    [(p) => p[1] - ymin, 1],
    [(p) => ymax - p[1], 1],
  ];
  let out: Point2[] = [...polygon];
  for (const [inside] of edges) {
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const a = input[i];
      const b = input[(i + 1) % input.length];
      const da = inside(a);
      const db = inside(b);
      if (da >= 0) out.push(a);
      if ((da >= 0) !== (db >= 0)) {
        const t = da / (da - db);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
  }
  const same = (a: Point2, b: Point2) => a[0] === b[0] && a[1] === b[1];
  return out.filter((p, i) => !same(p, out[(i + 1) % out.length]) || out.length === 1);
}

function add(a: Vec3, b: Vec3, scale = 1): Vec3 {
  return [a[0] + b[0] * scale, a[1] + b[1] * scale, a[2] + b[2] * scale];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(a: Vec3): Vec3 {
  const length = Math.hypot(...a);
  return [a[0] / length, a[1] / length, a[2] / length];
}

function noGroundFootprint([x, y]: Vec3): Footprint {
  const p: Point2 = [x, y];
  return {
    corners: [p, p, p, p],
    polygon: [],
    bbox: [x, x, y, y],
    center: p,
    groundMetersPerPixel: NaN,
    clipped: false,
    missesGround: true,
  };
}

export function computeFootprint(input: FootprintInput): Footprint {
  const { camera, viewport, maxDistance } = input;
  const planeZ = (input.groundFt ?? DEFAULT_GROUND_FT) * input.verticalExaggeration;
  const forward = normalize(add(camera.focalPoint, camera.position, -1));
  const right = normalize(cross(forward, camera.viewUp));
  const up = cross(right, forward);
  const aspect = viewport.width / viewport.height;
  const halfHeight = camera.parallelProjection ? camera.parallelScale : Math.tan((camera.viewAngle * Math.PI) / 360);
  // A parallel camera's depth does not change the picture, so a ray starting past the plane
  // still sees it, as long as the camera as a whole looks towards the plane.
  const facesPlane = (planeZ - camera.position[2]) * forward[2] > 0;

  /** The ray through normalized screen coordinates in [-1, 1], and where it meets the plane. */
  const cast = (sx: number, sy: number): { direction: Vec3; t: number; hit: Point2 | null } => {
    const offset = add(add([0, 0, 0], right, sx * halfHeight * aspect), up, sy * halfHeight);
    const origin = camera.parallelProjection ? add(camera.position, offset) : camera.position;
    const direction = camera.parallelProjection ? forward : normalize(add(forward, offset));
    const t = (planeZ - origin[2]) / direction[2];
    const reaches = Number.isFinite(t) && (t > 0 || (camera.parallelProjection && facesPlane));
    if (!reaches) return { direction, t, hit: null };
    const hit = add(origin, direction, t);
    return { direction, t, hit: [hit[0], hit[1]] };
  };

  const middle = cast(0, 0);
  if (!middle.hit) return noGroundFootprint(camera.position);
  const center = middle.hit;

  /**
   * Ground point at screen coordinates. One that misses the ground or lies farther than
   * `maxDistance` from the center is moved to that distance from the center, in the direction
   * of the hit, or of the ray's heading when it misses.
   */
  const groundPoint = (sx: number, sy: number): { point: Point2; clipped: boolean } => {
    const { direction, hit } = cast(sx, sy);
    const [dx, dy] = hit ? [hit[0] - center[0], hit[1] - center[1]] : [direction[0], direction[1]];
    const length = Math.hypot(dx, dy);
    if (hit && length <= maxDistance) return { point: hit, clipped: false };
    const scale = length > 0 ? maxDistance / length : 0;
    return { point: [center[0] + dx * scale, center[1] + dy * scale], clipped: true };
  };

  const corners = [groundPoint(-1, -1), groundPoint(1, -1), groundPoint(1, 1), groundPoint(-1, 1)];
  const nextPixel = groundPoint(2 / viewport.width, 0).point;
  const quad = corners.map((c) => c.point) as Footprint['corners'];
  const polygon = input.domain ? clipToBox(quad, input.domain) : quad;

  return {
    corners: quad,
    polygon,
    bbox: boundsOf(polygon.length > 0 ? polygon : quad),
    center,
    groundMetersPerPixel: Math.hypot(nextPixel[0] - center[0], nextPixel[1] - center[1]) * input.linearUnitMeters,
    clipped: corners.some((c) => c.clipped),
    missesGround: false,
  };
}
