import { describe, expect, it } from 'vitest';
import type { Bounds, Vec3 } from '../scene/layers';
import {
  blendCamera,
  cameraDistance,
  domainBox,
  domainFrame,
  fromDomainFrame,
  isCameraState,
  isHello,
  isSceneParams,
  toDomainFrame,
  type CameraState,
  type SceneParams,
} from './viewState';

const bounds: Bounds = [1000, 7000, 2000, 10000, -3000, -1000];

const cam = (position: Vec3, focalPoint: Vec3 = [0, 0, 0], viewUp: Vec3 = [0, 0, 1]): CameraState => ({
  position,
  focalPoint,
  viewUp,
  viewAngle: 30,
  parallel: false,
  parallelScale: 1,
});

const close = (a: Vec3, b: Vec3) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 6));

describe('domain frame', () => {
  it('centers on the domain with the horizontal half-diagonal as unit, z exaggerated', () => {
    const f = domainFrame(bounds, 10);
    expect(f.center).toEqual([4000, 6000, -20000]);
    expect(f.scale).toBe(5000);
    close(domainBox(bounds, 10), [0.6, 0.8, 2]);
  });

  it('round-trips a camera', () => {
    const f = domainFrame(bounds, 25);
    const world: CameraState = { ...cam([9000, -4000, 30000], [4000, 6000, -50000]), parallelScale: 1234 };
    const d = toDomainFrame(world, f);
    expect(d.parallelScale).toBeCloseTo(1234 / 5000);
    const back = fromDomainFrame(d, f);
    close(back.position, world.position);
    close(back.focalPoint, world.focalPoint);
    expect(back.parallelScale).toBeCloseTo(1234);
  });
});

describe('blendCamera', () => {
  const a = cam([1, 0, 0]);
  const b = cam([0, 3, 0]);

  it('returns the ends at t = 0 and 1', () => {
    expect(blendCamera(a, b, 0)).toBe(a);
    expect(blendCamera(a, b, 1)).toBe(b);
  });

  it('swings the eye about the focal point rather than cutting across', () => {
    const mid = blendCamera(a, b, 0.5);
    expect(Math.hypot(...mid.position)).toBeCloseTo(2);
    close(mid.position, [Math.SQRT2, Math.SQRT2, 0]);
  });

  it('keeps view up perpendicular to the view direction', () => {
    const tilted = cam([0, -1, 1], [0, 0, 0], [0, 1, 1]);
    for (const t of [0.25, 0.5, 0.75]) {
      const c = blendCamera(a, tilted, t);
      const d = c.position;
      expect(Math.abs(c.viewUp[0] * d[0] + c.viewUp[1] * d[1] + c.viewUp[2] * d[2])).toBeLessThan(1e-9);
      expect(Math.hypot(...c.viewUp)).toBeCloseTo(1);
    }
  });

  it('handles opposite eye directions', () => {
    const mid = blendCamera(cam([1, 0, 0]), cam([-1, 0, 0]), 0.5);
    expect(mid.position.every(Number.isFinite)).toBe(true);
    expect(Math.hypot(...mid.position)).toBeCloseTo(1);
  });

  it('measures distance between cameras', () => {
    expect(cameraDistance(a, a)).toBe(0);
    expect(cameraDistance(a, b)).toBeCloseTo(Math.hypot(1, 3));
  });
});

describe('validation', () => {
  const params: SceneParams = {
    v: 1,
    verticalExaggeration: 25,
    colorMode: 'elevation',
    colormap: 'Viridis (matplotlib)',
    zRange: [-3000, -500],
    domainBox: [0.6, 0.8, 0.2],
    surfaces: [{ id: 's1', label: 'Surface 1', color: '#fff', visible: true, opacity: 1 }],
  };

  it('accepts well-formed messages', () => {
    expect(isCameraState(cam([1, 2, 3]))).toBe(true);
    expect(isHello({ role: 'follower', name: 'x' })).toBe(true);
    expect(isSceneParams(params)).toBe(true);
  });

  it('rejects malformed messages', () => {
    expect(isCameraState({ ...cam([1, 2, 3]), viewUp: [0, 0, 0] })).toBe(false);
    expect(isCameraState(cam([0, 0, 0]))).toBe(false);
    expect(isCameraState({ ...cam([1, 2, 3]), viewAngle: 'x' })).toBe(false);
    expect(isHello({ role: 'admin', name: 'x' })).toBe(false);
    expect(isSceneParams({ ...params, v: 2 })).toBe(false);
    expect(isSceneParams({ ...params, colormap: 'nope' })).toBe(false);
    expect(isSceneParams({ ...params, surfaces: [{ id: 1 }] })).toBe(false);
  });
});
