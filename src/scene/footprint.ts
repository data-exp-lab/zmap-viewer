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
  /** Longest ray length from the camera, scene units. */
  maxDistance: number;
  linearUnitMeters: number;
}

export type Point2 = [number, number];

export interface Footprint {
  /** Bottom-left, bottom-right, top-right and top-left of the screen. */
  corners: [Point2, Point2, Point2, Point2];
  /** [xmin, xmax, ymin, ymax] of the corners and center. */
  bbox: [number, number, number, number];
  center: Point2;
  /** Measured along the screen's horizontal at the center, so not stretched by tilt. */
  groundMetersPerPixel: number;
  /** True when a corner's ground point was capped at `maxDistance` from the center. */
  clipped: boolean;
  /**
   * The center of the screen misses the ground or sees it farther than `maxDistance`. Nothing
   * else is usable then: the corners and center are the point under the camera and
   * `groundMetersPerPixel` is NaN.
   */
  tooFar: boolean;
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

function tooFarFootprint([x, y]: Vec3): Footprint {
  const p: Point2 = [x, y];
  return {
    corners: [p, p, p, p],
    bbox: [x, x, y, y],
    center: p,
    groundMetersPerPixel: NaN,
    clipped: false,
    tooFar: true,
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
  if (!middle.hit || middle.t > maxDistance) return tooFarFootprint(camera.position);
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
  const points = [...corners.map((c) => c.point), center];
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);

  return {
    corners: corners.map((c) => c.point) as Footprint['corners'],
    bbox: [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)],
    center,
    groundMetersPerPixel: Math.hypot(nextPixel[0] - center[0], nextPixel[1] - center[1]) * input.linearUnitMeters,
    clipped: corners.some((c) => c.clipped),
    tooFar: false,
  };
}
