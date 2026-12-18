import { describe, expect, it } from 'vitest';
import { clipToBox, computeFootprint, type CameraState, type FootprintInput, type Point2 } from './footprint.ts';

const FOOT = 0.3048;

/** Looks straight down from 1000 above (1000, 2000) on the default ground, north up. */
const topDown: CameraState = {
  position: [1000, 2000, 1600],
  focalPoint: [1000, 2000, 600],
  viewUp: [0, 1, 0],
  viewAngle: 90,
  parallelProjection: false,
  parallelScale: 1,
};

/** Looks north, 30 degrees below the horizon. */
const oblique: CameraState = {
  ...topDown,
  position: [0, 0, 1600],
  focalPoint: [0, Math.sqrt(3) * 1000, 600],
  viewUp: [0, 0, 1],
  viewAngle: 30,
};

function footprint(camera: CameraState, overrides: Partial<FootprintInput> = {}) {
  return computeFootprint({
    camera,
    viewport: { width: 800, height: 600 },
    verticalExaggeration: 1,
    maxDistance: 1e5,
    linearUnitMeters: 1,
    ...overrides,
  });
}

function expectPoints(actual: Point2[], expected: Point2[]): void {
  actual.forEach((p, i) => {
    expect(p[0]).toBeCloseTo(expected[i][0], 6);
    expect(p[1]).toBeCloseTo(expected[i][1], 6);
  });
}

describe('computeFootprint', () => {
  it('gives the expected rectangle looking straight down', () => {
    const f = footprint(topDown, { linearUnitMeters: FOOT });
    const halfWidth = 4000 / 3;
    expectPoints(f.corners, [
      [1000 - halfWidth, 1000],
      [1000 + halfWidth, 1000],
      [1000 + halfWidth, 3000],
      [1000 - halfWidth, 3000],
    ]);
    expectPoints([f.center], [[1000, 2000]]);
    expect(f.bbox[0]).toBeCloseTo(1000 - halfWidth, 6);
    expect(f.bbox[1]).toBeCloseTo(1000 + halfWidth, 6);
    expect(f.bbox[2]).toBeCloseTo(1000, 6);
    expect(f.bbox[3]).toBeCloseTo(3000, 6);
    expect(f.groundMetersPerPixel).toBeCloseTo(((2 * halfWidth) / 800) * FOOT, 6);
    expect(f.clipped).toBe(false);
  });

  it('spreads the far corners in an oblique view', () => {
    const f = footprint(oblique);
    const [bl, br, tr, tl] = f.corners;
    expectPoints([f.center], [[0, Math.sqrt(3) * 1000]]);
    expect(Math.hypot(...tl)).toBeGreaterThan(Math.hypot(...bl));
    expect(Math.hypot(...tr)).toBeGreaterThan(Math.hypot(...br));
    expect(tr[0] - tl[0]).toBeGreaterThan(br[0] - bl[0]);
    expect(f.clipped).toBe(false);
  });

  it('has no ground when the center misses it, however far the ground is otherwise', () => {
    const horizontal: CameraState = { ...oblique, focalPoint: [0, 1000, 1600] };
    const missing = footprint(horizontal);
    expect(missing.missesGround).toBe(true);
    expect(missing.polygon).toEqual([]);
    expect(missing.groundMetersPerPixel).toBeNaN();
    expect(missing.center).toEqual([0, 0]);

    // The center ray is 2000 long, which does not matter.
    const near = footprint(oblique, { maxDistance: 100 });
    expect(near.missesGround).toBe(false);
    expectPoints([near.center], [[0, Math.sqrt(3) * 1000]]);
  });

  it('clips the ground in view to the domain', () => {
    const f = footprint(topDown, { domain: [1000, 5000, 0, 2500] });
    const halfWidth = 4000 / 3;
    expect(f.polygon).toHaveLength(4);
    expect(f.bbox[0]).toBeCloseTo(1000, 6);
    expect(f.bbox[1]).toBeCloseTo(1000 + halfWidth, 6);
    expect(f.bbox[2]).toBeCloseTo(1000, 6);
    expect(f.bbox[3]).toBeCloseTo(2500, 6);
    // The corners are not clipped.
    expectPoints([f.corners[0]], [[1000 - halfWidth, 1000]]);

    expect(footprint(topDown, { domain: [1e5, 2e5, 0, 1] }).polygon).toEqual([]);
    expect(footprint(topDown, { domain: [-1e5, 1e5, -1e5, 1e5] }).polygon).toEqual(footprint(topDown).corners);
  });

  it('caps corners past the horizon along the ground from the center, never near the camera', () => {
    // 10 degrees below the horizon with a 30 degree field of view: the top corners look up.
    const tilt = (10 * Math.PI) / 180;
    const shallow: CameraState = { ...oblique, focalPoint: [0, Math.cos(tilt) * 1000, 1600 - Math.sin(tilt) * 1000] };
    const f = footprint(shallow, { maxDistance: 20_000 });
    expect(f.missesGround).toBe(false);
    expect(f.clipped).toBe(true);
    const centerY = 1000 / Math.tan(tilt);
    expectPoints([f.center], [[0, centerY]]);
    for (const [x, y] of f.corners.slice(2)) {
      expect(Math.hypot(x - f.center[0], y - f.center[1])).toBeCloseTo(20_000, 6);
      // Ahead of the center, not back at the camera.
      expect(y).toBeGreaterThan(centerY);
    }
    expect(f.corners[2][0]).toBeGreaterThan(0);
    expect(f.corners[3][0]).toBeLessThan(0);
    for (const [, y] of f.corners.slice(0, 2)) expect(y).toBeLessThan(centerY);
    expect([...f.corners.flat(), ...f.bbox, f.groundMetersPerPixel].every(Number.isFinite)).toBe(true);
  });

  it('caps ground hits farther than maxDistance from the center', () => {
    const f = footprint(oblique);
    expect(f.clipped).toBe(false);
    // The top corners are about 2400 from the center and the bottom ones about 880.
    const near = footprint(oblique, { maxDistance: 2100 });
    const center = near.center;
    expect(near.clipped).toBe(true);
    for (const [x, y] of near.corners) expect(Math.hypot(x - center[0], y - center[1])).toBeLessThanOrEqual(2100 + 1e-6);
    expect(Math.hypot(near.corners[2][0] - center[0], near.corners[2][1] - center[1])).toBeCloseTo(2100, 6);
    expectPoints(near.corners.slice(0, 2), f.corners.slice(0, 2));
  });

  it('moves the ground plane with vertical exaggeration', () => {
    const high: CameraState = { ...topDown, position: [1000, 2000, 2200] };
    const one = footprint(high);
    const two = footprint(high, { verticalExaggeration: 2 });
    expect(two.groundMetersPerPixel).toBeCloseTo((one.groundMetersPerPixel * 1000) / 1600, 6);
    expect(two.bbox[3] - two.bbox[2]).toBeCloseTo(2000, 6);
    expect(one.bbox[3] - one.bbox[2]).toBeCloseTo(3200, 6);
    expect(footprint(high, { groundFt: 1200 }).bbox).toEqual(two.bbox);
  });

  it('casts parallel rays in parallel projection', () => {
    const f = footprint({ ...topDown, parallelProjection: true, parallelScale: 300 });
    expectPoints(f.corners, [
      [600, 1700],
      [1400, 1700],
      [1400, 2300],
      [600, 2300],
    ]);
    expect(f.groundMetersPerPixel).toBeCloseTo(1, 6);
    expect(f.clipped).toBe(false);
  });

  it('keeps an oblique parallel view whose lower rays start under the ground', () => {
    const f = footprint({ ...oblique, parallelProjection: true, parallelScale: 2000 });
    expect(f.clipped).toBe(false);
    expect(f.corners[0][1]).toBeCloseTo(Math.sqrt(3) * 1000 - 4000, 6);
    expect(f.corners[3][1]).toBeCloseTo(Math.sqrt(3) * 1000 + 4000, 6);
  });
});

describe('clipToBox', () => {
  it('cuts a triangle crossing a corner of the box', () => {
    const clipped = clipToBox(
      [
        [-1, -1],
        [3, -1],
        [-1, 3],
      ],
      [0, 2, 0, 2],
    );
    // The box minus the triangle above the line x + y = 2.
    expect(clipped).toHaveLength(3);
    expect(new Set(clipped.map(([x, y]) => `${x},${y}`))).toEqual(new Set(['0,0', '2,0', '0,2']));
  });
});
