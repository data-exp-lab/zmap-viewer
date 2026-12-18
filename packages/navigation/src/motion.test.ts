import { describe, expect, it, vi } from 'vitest';
import type { Vec3 } from '@data-exp-lab/core';
import { CameraMotion } from './motion.ts';
import type { CameraState } from './camera.ts';

const cam = (position: Vec3): CameraState => ({
  position,
  focalPoint: [0, 0, 0],
  viewUp: [0, 0, 1],
  viewAngle: 30,
  parallel: false,
  parallelScale: 1,
});

function setup() {
  let camera = cam([1, 0, 0]);
  let time = 0;
  const frames: ((now: number) => void)[] = [];
  const onSettle = vi.fn();
  const motion = new CameraMotion({
    get: () => camera,
    set: (c) => {
      camera = c;
    },
    onSettle,
    durationMs: 100,
    raf: (cb) => frames.push(cb),
    cancelRaf: () => frames.splice(0),
    now: () => time,
  });
  const tick = (ms: number) => {
    time += ms;
    const cb = frames.shift();
    cb?.(time);
  };
  return { motion, tick, onSettle, frames, camera: () => camera };
}

describe('CameraMotion', () => {
  it('eases to a jump target over the duration, then settles once', () => {
    const s = setup();
    s.motion.jumpTo(cam([0, 2, 0]));
    s.tick(50);
    const mid = s.camera().position;
    expect(mid[0]).toBeGreaterThan(0);
    expect(mid[1]).toBeGreaterThan(0);
    s.tick(60);
    expect(s.camera().position).toEqual([0, 2, 0]);
    expect(s.onSettle).toHaveBeenCalledTimes(1);
    expect(s.frames).toHaveLength(0);
    expect(s.motion.moving).toBe(false);
  });

  it('retargets a running jump without restarting it', () => {
    const s = setup();
    s.motion.jumpTo(cam([0, 2, 0]));
    s.tick(50);
    s.motion.track(cam([0, 3, 0]));
    s.tick(60);
    expect(s.camera().position[1]).toBeCloseTo(3);
    expect(s.onSettle).toHaveBeenCalledTimes(1);
  });

  it('tracks a target and converges', () => {
    const s = setup();
    s.motion.track(cam([0, 1, 0]));
    for (let i = 0; i < 200 && s.motion.moving; i++) s.tick(16);
    expect(s.motion.moving).toBe(false);
    expect(s.camera().position).toEqual([0, 1, 0]);
    expect(s.onSettle).toHaveBeenCalledTimes(1);
  });

  it('stop leaves the camera where it is', () => {
    const s = setup();
    s.motion.jumpTo(cam([0, 2, 0]));
    s.tick(50);
    const at = s.camera();
    s.motion.stop();
    s.tick(50);
    expect(s.camera()).toBe(at);
    expect(s.onSettle).not.toHaveBeenCalled();
  });
});
