import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CameraState } from './camera.ts';
import { aimed, orientation, range } from './moves.ts';
import type { Vec3 } from '@data-exp-lab/core';
import { BOOST, dragModeFor, keyRates, NavigationController, NO_RATES, type NavigationHost } from './controller.ts';

/**
 * A fake viewport: 100 x 100 CSS pixels, orthographic-ish rays straight down the view direction
 * from a grid in front of the camera. Enough for the controller, which only asks for rays.
 */
function fakeHost(picked: Vec3 | null = null) {
  let camera: CameraState = aimed(
    { position: [0, 0, 0], focalPoint: [0, 1, 0], viewUp: [0, 0, 1], viewAngle: 30, parallel: false, parallelScale: 1 },
    [0, -100, 100],
    0,
    45,
    Math.hypot(100, 100),
  );
  const events: string[] = [];
  const host: NavigationHost = {
    camera: () => camera,
    setCamera: (c) => (camera = c),
    animateTo: (c) => {
      events.push('animate');
      camera = c;
    },
    ray: (px, py) => {
      // Perspective from the eye through a screen 1 unit ahead, 30 degrees tall.
      const c = camera;
      const f = [c.focalPoint[0] - c.position[0], c.focalPoint[1] - c.position[1], c.focalPoint[2] - c.position[2]];
      const l = Math.hypot(...f);
      const fw = f.map((v) => v / l);
      const up = c.viewUp;
      const right = [fw[1] * up[2] - fw[2] * up[1], fw[2] * up[0] - fw[0] * up[2], fw[0] * up[1] - fw[1] * up[0]];
      const s = Math.tan((15 * Math.PI) / 180);
      const [u, v] = [((px - 50) / 50) * s, ((50 - py) / 50) * s];
      return { origin: c.position, direction: [0, 1, 2].map((k) => fw[k] + right[k] * u + up[k] * v) as Vec3 };
    },
    pickPoint: async () => picked,
    speedScale: () => 100,
    claimsDoubleClick: (px) => px < 10,
    begin: () => events.push('begin'),
    end: () => events.push('end'),
  };
  return { host, events, camera: () => camera };
}

afterEach(() => vi.useRealTimers());

describe('NavigationController', () => {
  it('pans by grabbing the ground: the grabbed point follows the cursor', async () => {
    const { host, events, camera } = fakeHost([0, 0, 0]);
    const nav = new NavigationController(host);
    nav.startDrag('pan', 50, 50);
    await Promise.resolve();
    nav.moveDrag(60, 50);
    nav.endDrag();
    expect(events).toEqual(['begin', 'end']);
    expect(camera().position[0]).toBeLessThan(0);
    expect(camera().position[2]).toBeCloseTo(100, 6);
    // The grabbed point is under the cursor at (60, 50).
    const ray = host.ray(60, 50);
    const t = -ray.origin[2] / ray.direction[2];
    expect(ray.origin[0] + t * ray.direction[0]).toBeCloseTo(0, 4);
  });

  it('orbits about the picked point and keeps the horizon level', async () => {
    const pivot: Vec3 = [10, 5, 0];
    const { host, camera } = fakeHost(pivot);
    const nav = new NavigationController(host);
    const before = Math.hypot(...camera().position.map((p, k) => p - pivot[k]));
    nav.startDrag('orbit', 50, 50);
    await Promise.resolve();
    nav.moveDrag(150, 80);
    nav.endDrag();
    const o = orientation(camera());
    expect(o.heading).toBeCloseTo(30, 4);
    expect(o.pitch).toBeCloseTo(54, 4);
    expect(Math.hypot(...camera().position.map((p, k) => p - pivot[k]))).toBeCloseTo(before, 6);
    expect(camera().viewUp[2]).toBeGreaterThan(0);
  });

  it('looks around without moving the eye', () => {
    const { host, camera } = fakeHost();
    const nav = new NavigationController(host);
    nav.viewportHeight = 300;
    const eye = camera().position;
    nav.startDrag('look', 50, 50);
    nav.moveDrag(80, 50);
    expect(camera().position).toEqual(eye);
    expect(orientation(camera()).heading).toBeCloseTo(360 - 3, 4);
  });

  it('zooms toward the cursor, one interaction per burst of wheel events', () => {
    vi.useFakeTimers();
    const { host, events, camera } = fakeHost();
    const nav = new NavigationController(host);
    const r0 = range(camera());
    nav.wheel(50, 50, -100, 0);
    nav.wheel(50, 50, -100, 10);
    expect(range(camera())).toBeLessThan(r0 * 0.8);
    expect(events).toEqual(['begin']);
    vi.advanceTimersByTime(300);
    expect(events).toEqual(['begin', 'end']);
  });

  it('flies toward a double-clicked point unless the host claims it', async () => {
    const { host, events, camera } = fakeHost([20, 0, 0]);
    const nav = new NavigationController(host);
    await nav.flyToward(5, 50);
    expect(events).toEqual([]);
    await nav.flyToward(50, 50);
    expect(events).toEqual(['animate']);
    expect(camera().focalPoint).toEqual([20, 0, 0]);
  });

  it('pinches to zoom and twists to turn', () => {
    const { host, camera } = fakeHost();
    const nav = new NavigationController(host);
    const r0 = range(camera());
    nav.startPinch([40, 50], [60, 50]);
    nav.movePinch([30, 50], [70, 50]);
    expect(range(camera())).toBeCloseTo(r0 / 2, 4);
    nav.movePinch([50, 30], [50, 70]);
    expect(orientation(camera()).heading).toBeCloseTo(270, 4);
    nav.endPinch();
  });

  it('runs continuous moves from several sources, starting and ending one interaction', () => {
    const { host, events, camera } = fakeHost();
    const nav = new NavigationController(host);
    const ticks = vi.fn();
    nav.requestTicks = ticks;
    nav.setRates('keys', { ...NO_RATES, forward: 1 });
    nav.setRates('device', { ...NO_RATES, turn: 0.5 });
    expect(ticks).toHaveBeenCalledTimes(2);
    expect(nav.wantsTicks).toBe(true);
    // A long frame counts as a tenth of a second, so a stall does not jump the camera.
    nav.tick(0.5);
    expect(camera().position[1]).toBeCloseTo(-90, 4);
    expect(orientation(camera()).heading).toBeCloseTo(3, 4);
    // Shift speeds moves from every source, but not turns.
    nav.boosted = true;
    nav.tick(0.1);
    expect(camera().position[1]).toBeCloseTo(-90 + 10 * BOOST * Math.cos((3 * Math.PI) / 180), 4);
    expect(orientation(camera()).heading).toBeCloseTo(6, 4);
    nav.setRates('keys', NO_RATES);
    nav.setRates('device', NO_RATES);
    nav.tick(0.016);
    expect(nav.wantsTicks).toBe(false);
    expect(events).toEqual(['begin', 'end']);
  });
});

describe('input mapping', () => {
  it('chooses the drag from the button and modifiers', () => {
    const e = { button: 0, ctrlKey: false, metaKey: false, shiftKey: false };
    expect(dragModeFor(e)).toBe('pan');
    expect(dragModeFor({ ...e, button: 2 })).toBe('orbit');
    expect(dragModeFor({ ...e, ctrlKey: true })).toBe('orbit');
    expect(dragModeFor({ ...e, button: 1 })).toBe('look');
    expect(dragModeFor({ ...e, shiftKey: true })).toBe('look');
    expect(dragModeFor({ ...e, button: 3 })).toBeNull();
  });

  it('adds up held keys', () => {
    expect(keyRates(new Set(['KeyW', 'KeyD', 'ArrowLeft']))).toMatchObject({ forward: 1, right: 1, turn: -1 });
    expect(keyRates(new Set(['KeyW', 'KeyS'])).forward).toBe(0);
  });
});
