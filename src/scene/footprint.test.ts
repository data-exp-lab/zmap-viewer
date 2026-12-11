import { describe, expect, it } from 'vitest';
import { computeFootprint, type CameraState, type FootprintInput, type Point2 } from './footprint';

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

  it('caps rays above the horizon', () => {
    const horizontal: CameraState = { ...oblique, focalPoint: [0, 1000, 1600] };
    const f = footprint(horizontal, { maxDistance: 5000 });
    expect(f.clipped).toBe(true);
    expect([...f.corners.flat(), ...f.bbox, ...f.center, f.groundMetersPerPixel].every(Number.isFinite)).toBe(true);
    expectPoints([f.center], [[0, 5000]]);
    for (const [x, y] of f.corners.slice(2)) {
      expect(Math.hypot(x, y)).toBeLessThanOrEqual(5000);
      expect(y).toBeGreaterThan(f.corners[0][1]);
    }
    expect(f.groundMetersPerPixel).toBeGreaterThan(0);
  });

  it('caps ground hits beyond maxDistance', () => {
    const f = footprint(oblique, { maxDistance: 2100 });
    expect(f.clipped).toBe(true);
    for (const [x, y] of f.corners) expect(Math.hypot(x, y)).toBeLessThanOrEqual(2100);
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
