/**
 * Map-style navigation: the camera never rolls (z stays up on screen) and moves by heading and
 * pitch rather than by free rotation. Works on cameras in drawn coordinates (z exaggerated), so a
 * gesture feels the same at any vertical exaggeration.
 *
 * Heading is degrees clockwise from north (+y); pitch is degrees below the horizon, so 90 looks
 * straight down and negative pitch looks up (from below a surface, say).
 */
import type { Vec3 } from '@data-exp-lab/core';
import type { CameraState } from './camera.ts';

/** Pitch stays this far from straight up or down, where heading is undefined. */
export const MAX_PITCH = 89.5;
const RAD = Math.PI / 180;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);

export interface Orientation {
  heading: number;
  pitch: number;
}

/** A unit view direction from heading and pitch. */
export function direction(heading: number, pitch: number): Vec3 {
  const h = heading * RAD;
  const p = pitch * RAD;
  return [Math.sin(h) * Math.cos(p), Math.cos(h) * Math.cos(p), -Math.sin(p)];
}

/** The up vector of an unrolled camera with this heading and pitch. */
export function upVector(heading: number, pitch: number): Vec3 {
  return direction(heading, pitch - 90);
}

/**
 * Heading and pitch of a camera. Looking straight down or up, the heading comes from the view-up
 * vector instead, so a top-down view keeps its rotation.
 */
export function orientation(c: CameraState): Orientation {
  const d = sub(c.focalPoint, c.position);
  const horizontal = Math.hypot(d[0], d[1]);
  const pitch = Math.atan2(-d[2], horizontal) / RAD;
  const [hx, hy] = horizontal > 1e-9 * len(d) ? [d[0], d[1]] : d[2] < 0 ? [c.viewUp[0], c.viewUp[1]] : [-c.viewUp[0], -c.viewUp[1]];
  return { heading: normalizeHeading(Math.atan2(hx, hy) / RAD), pitch };
}

export function normalizeHeading(h: number): number {
  const r = h % 360;
  return r < 0 ? r + 360 : r;
}

const clampPitch = (p: number, max = MAX_PITCH): number => Math.max(-max, Math.min(max, p));

/** The camera looking from `position` with this heading and pitch, its focal point `distance` away. */
export function aimed(c: CameraState, position: Vec3, heading: number, pitch: number, distance: number): CameraState {
  const p = clampPitch(pitch);
  return { ...c, position, focalPoint: add(position, mul(direction(heading, p), distance)), viewUp: upVector(heading, p) };
}

/** The same camera with any roll removed. */
export function leveled(c: CameraState): CameraState {
  const { heading, pitch } = orientation(c);
  return aimed(c, c.position, heading, pitch, len(sub(c.focalPoint, c.position)));
}

/**
 * Swings the camera about `pivot`: heading turns about the vertical through it, pitch tilts the
 * view about the horizontal through it. Pitch is kept within `minPitch` and `MAX_PITCH`, so by
 * default the eye cannot swing under the pivot.
 */
export function orbit(c: CameraState, pivot: Vec3, dHeading: number, dPitch: number, minPitch = 0): CameraState {
  const { heading, pitch } = orientation(c);
  const newPitch = Math.max(Math.min(minPitch, pitch), clampPitch(pitch + dPitch));
  const newHeading = heading + dHeading;
  // The eye's and the focal point's offsets from the pivot, in the camera's own frame (forward,
  // right, up), are kept: re-expressed in the new frame they give the swung camera.
  const frame = (h: number, p: number): [Vec3, Vec3, Vec3] => {
    const f = direction(h, p);
    const r = direction(h + 90, 0);
    return [f, r, upVector(h, p)];
  };
  const [f0, r0, u0] = frame(heading, pitch);
  const [f1, r1, u1] = frame(newHeading, newPitch);
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const move = (p: Vec3): Vec3 => {
    const o = sub(p, pivot);
    const [a, b, cc] = [dot(o, f0), dot(o, r0), dot(o, u0)];
    return add(pivot, add(add(mul(f1, a), mul(r1, b)), mul(u1, cc)));
  };
  return { ...c, position: move(c.position), focalPoint: move(c.focalPoint), viewUp: u1 };
}

/** Turns the view without moving the eye. */
export function look(c: CameraState, dHeading: number, dPitch: number): CameraState {
  const { heading, pitch } = orientation(c);
  return aimed(c, c.position, heading + dHeading, pitch + dPitch, len(sub(c.focalPoint, c.position)));
}

/** Moves eye and focal point together. */
export function translate(c: CameraState, d: Vec3): CameraState {
  return { ...c, position: add(c.position, d), focalPoint: add(c.focalPoint, d) };
}

export interface Ray {
  origin: Vec3;
  direction: Vec3;
}

/** Where a ray meets the horizontal plane at height `z`, if ahead of its origin. */
export function rayAtHeight(ray: Ray, z: number): Vec3 | null {
  const dz = ray.direction[2];
  if (Math.abs(dz) < 1e-12) return null;
  const t = (z - ray.origin[2]) / dz;
  return t > 0 ? add(ray.origin, mul(ray.direction, t)) : null;
}

/**
 * Pans so that `anchor`, the point grabbed, lies under the cursor again: the camera moves in the
 * horizontal plane only. `ray` is the cursor's ray for the current camera. Returns the camera
 * unchanged when the ray misses the anchor's plane (the cursor is above the horizon).
 */
export function dragGround(c: CameraState, anchor: Vec3, ray: Ray, maxStep = Infinity): CameraState {
  const hit = rayAtHeight(ray, anchor[2]);
  if (!hit) return c;
  const d: Vec3 = [anchor[0] - hit[0], anchor[1] - hit[1], 0];
  const l = len(d);
  return translate(c, l > maxStep ? mul(d, maxStep / l) : d);
}

/**
 * Zooms toward `target` by `factor` (below 1 moves closer). The eye and focal point both scale
 * about the target, so the target stays under the cursor; the eye stays at least `minDistance`
 * from it. Parallel projection scales its view instead.
 */
export function zoomToward(c: CameraState, target: Vec3, factor: number, minDistance = 0): CameraState {
  if (c.parallel) {
    const s = c.parallelScale * factor;
    const shift = mul(sub(target, c.focalPoint), 1 - factor);
    const moved = translate(c, [shift[0], shift[1], shift[2]]);
    return { ...moved, parallelScale: s };
  }
  const eye = sub(c.position, target);
  const d = len(eye);
  const f = d * factor < minDistance ? minDistance / Math.max(d, 1e-12) : factor;
  if (f >= 1 && factor < 1) return c;
  return { ...c, position: add(target, mul(eye, f)), focalPoint: add(target, mul(sub(c.focalPoint, target), f)) };
}

/**
 * Moves in the camera's heading frame: `forward` along the heading on the level, `right` across
 * it, `up` vertically. Distances in drawn units.
 */
export function fly(c: CameraState, forward: number, right: number, up: number): CameraState {
  const { heading } = orientation(c);
  const f = direction(heading, 0);
  const r = direction(heading + 90, 0);
  return translate(c, add(add(mul(f, forward), mul(r, right)), [0, 0, up]));
}

/** Eye distance to the focal point. */
export function range(c: CameraState): number {
  return len(sub(c.focalPoint, c.position));
}

/** Share of the data's horizontal size added to the pace, so moving near or inside the data stays brisk. */
export const MIN_PACE = 0.05;

/**
 * A distance per second for continuous moves at full rate: the eye's distance from the data's
 * box (xmin, xmax, ymin, ymax, zmin, zmax in drawn coordinates) plus a share of its size, so
 * flying slows as the data comes near but not to a crawl.
 */
export function pace(eye: Vec3, bounds: readonly number[]): number {
  const [x0, x1, y0, y1, z0, z1] = bounds;
  if (!(x0 <= x1)) return 1;
  const outside = (v: number, lo: number, hi: number) => (v < lo ? lo - v : v > hi ? v - hi : 0);
  const d = Math.hypot(outside(eye[0], x0, x1), outside(eye[1], y0, y1), outside(eye[2], z0, z1));
  return d + MIN_PACE * Math.hypot(x1 - x0, y1 - y0);
}
