import { COLORMAPS, type ColormapName } from '../scene/colorMap';
import type { Bounds, Vec3 } from '../scene/layers';

/**
 * A camera in the domain frame: the origin is the domain center, one unit is the half-diagonal of
 * the domain's horizontal extent, and z is already exaggerated (as drawn). Peers never see
 * projected coordinates or need the dataset to use it.
 */
export interface CameraState {
  position: Vec3;
  focalPoint: Vec3;
  viewUp: Vec3;
  viewAngle: number;
  parallel: boolean;
  parallelScale: number;
}

export interface SurfaceParams {
  id: string;
  label: string;
  color: string;
  visible: boolean;
  opacity: number;
}

/** The primary's scene settings, which followers show. */
export interface SceneParams {
  v: 1;
  verticalExaggeration: number;
  colorMode: 'unit' | 'elevation';
  colormap: ColormapName;
  /** The elevation range the surface colors span, in feet. */
  zRange: [number, number];
  /** Half extents of the domain box in the domain frame, with z exaggerated. */
  domainBox: Vec3;
  surfaces: SurfaceParams[];
}

export type PeerRole = 'primary' | 'follower';

export interface Hello {
  role: PeerRole;
  name: string;
}

/** Maps world (scene) coordinates, with z exaggerated, to the domain frame and back. */
export interface DomainFrame {
  center: Vec3;
  scale: number;
}

/** `bounds` are unexaggerated scene bounds; the frame follows `ve` so a camera keeps its look at any VE. */
export function domainFrame(bounds: Bounds, ve: number): DomainFrame {
  const [x0, x1, y0, y1, z0, z1] = bounds;
  const scale = Math.hypot(x1 - x0, y1 - y0) / 2 || 1;
  return { center: [(x0 + x1) / 2, (y0 + y1) / 2, ((z0 + z1) / 2) * ve], scale };
}

export function domainBox(bounds: Bounds, ve: number): Vec3 {
  const { scale } = domainFrame(bounds, ve);
  const [x0, x1, y0, y1, z0, z1] = bounds;
  return [(x1 - x0) / 2 / scale, (y1 - y0) / 2 / scale, ((z1 - z0) * ve) / 2 / scale];
}

const toFrame = (p: Vec3, f: DomainFrame): Vec3 => [
  (p[0] - f.center[0]) / f.scale,
  (p[1] - f.center[1]) / f.scale,
  (p[2] - f.center[2]) / f.scale,
];

const fromFrame = (p: Vec3, f: DomainFrame): Vec3 => [
  p[0] * f.scale + f.center[0],
  p[1] * f.scale + f.center[1],
  p[2] * f.scale + f.center[2],
];

export function toDomainFrame(world: CameraState, f: DomainFrame): CameraState {
  return {
    ...world,
    position: toFrame(world.position, f),
    focalPoint: toFrame(world.focalPoint, f),
    viewUp: [...world.viewUp],
    parallelScale: world.parallelScale / f.scale,
  };
}

export function fromDomainFrame(camera: CameraState, f: DomainFrame): CameraState {
  return {
    ...camera,
    position: fromFrame(camera.position, f),
    focalPoint: fromFrame(camera.focalPoint, f),
    viewUp: [...camera.viewUp],
    parallelScale: camera.parallelScale * f.scale,
  };
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Vec3): number => Math.hypot(...a);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const norm = (a: Vec3): Vec3 => {
  const l = len(a);
  return l > 0 ? mul(a, 1 / l) : a;
};

/** Any unit vector perpendicular to `a`. */
function perpendicular(a: Vec3): Vec3 {
  const other: Vec3 = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  return norm(sub(other, mul(a, dot(other, a))));
}

/** Normalized lerp between unit vectors; opposite vectors turn through a perpendicular. */
function nlerpDir(a: Vec3, b: Vec3, t: number): Vec3 {
  if (dot(a, b) < -0.999) {
    const mid = perpendicular(a);
    return t < 0.5 ? norm(lerp3(a, mid, t * 2)) : norm(lerp3(mid, b, t * 2 - 1));
  }
  const v = norm(lerp3(a, b, t));
  return len(v) > 0 ? v : b;
}

/**
 * The camera a fraction `t` of the way from `a` to `b`. The eye swings about the focal point
 * (direction and distance blend separately), so it does not cut through the scene.
 */
export function blendCamera(a: CameraState, b: CameraState, t: number): CameraState {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const focalPoint = lerp3(a.focalPoint, b.focalPoint, t);
  const offA = sub(a.position, a.focalPoint);
  const offB = sub(b.position, b.focalPoint);
  const dir = nlerpDir(norm(offA), norm(offB), t);
  const position = add(focalPoint, mul(dir, lerp(len(offA), len(offB), t)));
  let up = nlerpDir(norm(a.viewUp), norm(b.viewUp), t);
  up = sub(up, mul(dir, dot(up, dir)));
  const viewUp = len(up) > 1e-6 ? norm(up) : perpendicular(dir);
  return {
    position,
    focalPoint,
    viewUp,
    viewAngle: lerp(a.viewAngle, b.viewAngle, t),
    parallel: b.parallel,
    parallelScale: lerp(a.parallelScale, b.parallelScale, t),
  };
}

/** Largest difference between two cameras, in the units of their coordinates. */
export function cameraDistance(a: CameraState, b: CameraState): number {
  return Math.max(
    len(sub(a.position, b.position)),
    len(sub(a.focalPoint, b.focalPoint)),
    len(sub(a.viewUp, b.viewUp)) * len(sub(b.position, b.focalPoint)),
    Math.abs(a.parallelScale - b.parallelScale),
    a.parallel === b.parallel ? 0 : Infinity,
  );
}

export const easeOutCubic = (t: number): number => 1 - (1 - t) ** 3;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isVec3 = (x: unknown): x is Vec3 => Array.isArray(x) && x.length === 3 && x.every(isNum);

export function isCameraState(x: unknown): x is CameraState {
  return (
    isObject(x) &&
    isVec3(x.position) &&
    isVec3(x.focalPoint) &&
    isVec3(x.viewUp) &&
    len(x.viewUp) > 0 &&
    len(sub(x.position, x.focalPoint)) > 0 &&
    isNum(x.viewAngle) &&
    typeof x.parallel === 'boolean' &&
    isNum(x.parallelScale)
  );
}

function isSurfaceParams(x: unknown): x is SurfaceParams {
  return (
    isObject(x) &&
    typeof x.id === 'string' &&
    typeof x.label === 'string' &&
    typeof x.color === 'string' &&
    typeof x.visible === 'boolean' &&
    isNum(x.opacity)
  );
}

export function isSceneParams(x: unknown): x is SceneParams {
  return (
    isObject(x) &&
    x.v === 1 &&
    isNum(x.verticalExaggeration) &&
    (x.colorMode === 'unit' || x.colorMode === 'elevation') &&
    (COLORMAPS as readonly unknown[]).includes(x.colormap) &&
    Array.isArray(x.zRange) &&
    x.zRange.length === 2 &&
    x.zRange.every(isNum) &&
    isVec3(x.domainBox) &&
    Array.isArray(x.surfaces) &&
    x.surfaces.every(isSurfaceParams)
  );
}

export function isHello(x: unknown): x is Hello {
  return isObject(x) && (x.role === 'primary' || x.role === 'follower') && typeof x.name === 'string';
}
