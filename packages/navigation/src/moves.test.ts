import { describe, expect, it } from 'vitest';
import type { CameraState } from './camera.ts';
import { aimed, dragGround, fly, leveled, look, MAX_PITCH, orbit, orientation, pace, range, rayAtHeight, zoomToward } from './moves.ts';
import type { Vec3 } from '@data-exp-lab/core';

const base: CameraState = { position: [0, 0, 0], focalPoint: [0, 1, 0], viewUp: [0, 0, 1], viewAngle: 30, parallel: false, parallelScale: 1 };
const cam = (position: Vec3, heading: number, pitch: number, distance = 10) => aimed(base, position, heading, pitch, distance);
const close = (a: readonly number[], b: readonly number[], digits = 6) => a.forEach((v, k) => expect(v).toBeCloseTo(b[k], digits));
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** No roll: the view-up vector is perpendicular to the view and its screen-right is level. */
function expectLevel(c: CameraState) {
  const d = sub(c.focalPoint, c.position);
  expect(dot(d, c.viewUp)).toBeCloseTo(0, 6);
  const right: Vec3 = [d[1] * c.viewUp[2] - d[2] * c.viewUp[1], d[2] * c.viewUp[0] - d[0] * c.viewUp[2], d[0] * c.viewUp[1] - d[1] * c.viewUp[0]];
  expect(right[2]).toBeCloseTo(0, 6);
  expect(c.viewUp[2]).toBeGreaterThanOrEqual(0);
}

describe('orientation', () => {
  it.each([
    [0, 0],
    [90, 30],
    [225, 60],
    [10, -40],
  ])('round-trips heading %d and pitch %d', (heading, pitch) => {
    const o = orientation(cam([5, 5, 5], heading, pitch));
    expect(o.heading).toBeCloseTo(heading, 6);
    expect(o.pitch).toBeCloseTo(pitch, 6);
  });

  it('keeps the heading of a top-down view from its view-up', () => {
    const down: CameraState = { ...base, position: [0, 0, 10], focalPoint: [0, 0, 0], viewUp: [1, 0, 0] };
    expect(orientation(down)).toEqual({ heading: 90, pitch: 90 });
  });

  it('levels a rolled camera, keeping where it looks', () => {
    const rolled: CameraState = { ...base, position: [0, -10, 5], focalPoint: [0, 0, 0], viewUp: [0.5, 0.3, 0.8] };
    const c = leveled(rolled);
    expectLevel(c);
    close(c.focalPoint, [0, 0, 0]);
  });

  it('keeps pitch off the poles', () => {
    expect(orientation(cam([0, 0, 0], 0, 120)).pitch).toBeCloseTo(MAX_PITCH, 6);
  });
});

describe('orbit', () => {
  const c = cam([0, -10, 10], 0, 45, Math.hypot(10, 10));
  const pivot: Vec3 = [0, 0, 0];

  it('turns about the vertical through the pivot', () => {
    const o = orbit(c, pivot, 90, 0);
    close(o.position, [-10, 0, 10]);
    close(o.focalPoint, [0, 0, 0]);
    expect(orientation(o).heading).toBeCloseTo(90, 6);
    expectLevel(o);
  });

  it('tilts about the pivot, keeping its distance, within limits', () => {
    const o = orbit(c, pivot, 0, 45);
    expect(range(o)).toBeCloseTo(range(c), 6);
    expect(orientation(o).pitch).toBeCloseTo(MAX_PITCH, 6);
    expect(orientation(orbit(c, pivot, 0, -80)).pitch).toBeCloseTo(0, 6);
    expect(orientation(orbit(c, pivot, 0, -80, -60)).pitch).toBeCloseTo(-35, 6);
    expectLevel(orbit(c, pivot, 30, 20));
  });

  it('keeps an off-centre pivot fixed', () => {
    const p: Vec3 = [3, 2, -1];
    const o = orbit(c, p, 37, 12);
    const before = sub(c.position, p);
    const after = sub(o.position, p);
    expect(Math.hypot(...after)).toBeCloseTo(Math.hypot(...before), 6);
  });

  it('does not let a camera already below the horizon jump up', () => {
    const under = cam([0, -10, -10], 0, -45);
    expect(orientation(orbit(under, pivot, 0, 5)).pitch).toBeCloseTo(-40, 6);
  });
});

describe('look', () => {
  it('turns without moving the eye', () => {
    const c = cam([1, 2, 3], 0, 10);
    const l = look(c, 30, 20);
    close(l.position, [1, 2, 3]);
    expect(orientation(l)).toMatchObject({ heading: expect.closeTo(30, 6), pitch: expect.closeTo(30, 6) });
    expect(range(l)).toBeCloseTo(10, 6);
    expectLevel(l);
  });
});

describe('dragGround and zoomToward', () => {
  it('moves the camera so the grabbed point is under the cursor again', () => {
    const c = cam([0, -10, 10], 0, 45);
    const anchor: Vec3 = [0, 0, 0];
    // The cursor has moved: its ray now meets z = 0 at (2, 1, 0).
    const ray = { origin: c.position, direction: sub([2, 1, 0], c.position) };
    const moved = dragGround(c, anchor, ray);
    close(moved.position, [-2, -11, 10]);
    expect(dragGround(c, anchor, { origin: c.position, direction: [0, 1, 0.1] })).toBe(c);
    expect(Math.hypot(...sub(dragGround(c, anchor, ray, 1).position, c.position))).toBeCloseTo(1, 6);
  });

  it('finds where a ray meets a height', () => {
    expect(rayAtHeight({ origin: [0, 0, 10], direction: [1, 0, -1] }, 0)).toEqual([10, 0, 0]);
    expect(rayAtHeight({ origin: [0, 0, 10], direction: [1, 0, 1] }, 0)).toBeNull();
  });

  it('zooms toward a point, keeping it in place, and stops short of it', () => {
    const c = cam([0, -10, 10], 0, 45);
    const target: Vec3 = [4, 0, 0];
    const z = zoomToward(c, target, 0.5);
    close(z.position, [2, -5, 5]);
    expect(orientation(z).pitch).toBeCloseTo(45, 6);
    const near = zoomToward(c, target, 1e-6, 2);
    expect(Math.hypot(...sub(near.position, target))).toBeCloseTo(2, 6);
    const flat = zoomToward({ ...c, parallel: true, parallelScale: 8 }, target, 0.5);
    expect(flat.parallelScale).toBe(4);
  });
});

describe('fly', () => {
  it('moves level along the heading whatever the pitch', () => {
    const c = cam([0, 0, 10], 90, 60);
    const f = fly(c, 5, 1, 2);
    close(f.position, [5, -1, 12]);
    expect(orientation(f).pitch).toBeCloseTo(60, 6);
  });
});

describe('pace', () => {
  const box = [0, 300, 0, 400, -10, 10];
  it('is the distance from the data plus a twentieth of its width', () => {
    expect(pace([150, 200, 0], box)).toBeCloseTo(25, 6);
    expect(pace([150, 200, 110], box)).toBeCloseTo(125, 6);
    expect(pace([-300, -400, 10], box)).toBeCloseTo(525, 6);
    expect(pace([0, 0, 0], [Infinity, -Infinity, 0, 0, 0, 0])).toBe(1);
  });
});
