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
  /** True when any corner or the center was cut off at `maxDistance`. */
  clipped: boolean;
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

  /** Ground point seen at normalized screen coordinates in [-1, 1]. */
  const cast = (sx: number, sy: number): { point: Point2; clipped: boolean } => {
    const offset = add(add([0, 0, 0], right, sx * halfHeight * aspect), up, sy * halfHeight);
    const origin = camera.parallelProjection ? add(camera.position, offset) : camera.position;
    const direction = camera.parallelProjection ? forward : normalize(add(forward, offset));
    const t = (planeZ - origin[2]) / direction[2];
    const reaches = Number.isFinite(t) && (t > 0 || (camera.parallelProjection && facesPlane));
    const clipped = !reaches || t > maxDistance;
    const hit = add(origin, direction, clipped ? maxDistance : t);
    return { point: [hit[0], hit[1]], clipped };
  };

  const bottomLeft = cast(-1, -1);
  const bottomRight = cast(1, -1);
  const topRight = cast(1, 1);
  const topLeft = cast(-1, 1);
  const center = cast(0, 0);
  const nextPixel = cast(2 / viewport.width, 0);

  const rays = [bottomLeft, bottomRight, topRight, topLeft, center];
  const xs = rays.map((r) => r.point[0]);
  const ys = rays.map((r) => r.point[1]);

  return {
    corners: [bottomLeft.point, bottomRight.point, topRight.point, topLeft.point],
    bbox: [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)],
    center: center.point,
    groundMetersPerPixel:
      Math.hypot(nextPixel.point[0] - center.point[0], nextPixel.point[1] - center.point[1]) * input.linearUnitMeters,
    clipped: rays.some((r) => r.clipped),
  };
}
