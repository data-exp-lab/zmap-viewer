import { blendCamera, cameraDistance, easeOutCubic, type CameraState } from '../model/camera';

export interface MotionOptions {
  get(): CameraState;
  set(camera: CameraState): void;
  /** Called once when the camera comes to rest after a jump or tracking. */
  onSettle?(): void;
  durationMs?: number;
  /** Fraction of the remaining way covered each frame while tracking. */
  followRate?: number;
  /** Distance under which tracking snaps to the target. */
  epsilon?: number;
  raf?: (cb: (now: number) => void) => number;
  cancelRaf?: (id: number) => void;
  now?: () => number;
}

/**
 * Moves a camera to targets: `jumpTo` eases there over a fixed time, `track` follows a target that
 * keeps changing. A new target during a jump retargets the jump, so it still ends smoothly.
 */
export class CameraMotion {
  private target: CameraState | null = null;
  private jump: { from: CameraState; start: number } | null = null;
  private frame: number | null = null;
  private readonly duration: number;
  private readonly rate: number;
  private readonly epsilon: number;
  private readonly raf: (cb: (now: number) => void) => number;
  private readonly cancelRaf: (id: number) => void;
  private readonly now: () => number;
  private readonly opts: MotionOptions;

  constructor(opts: MotionOptions) {
    this.opts = opts;
    this.duration = opts.durationMs ?? 450;
    this.rate = opts.followRate ?? 0.3;
    this.epsilon = opts.epsilon ?? 1e-4;
    this.raf = opts.raf ?? ((cb) => requestAnimationFrame(cb));
    this.cancelRaf = opts.cancelRaf ?? ((id) => cancelAnimationFrame(id));
    this.now = opts.now ?? (() => performance.now());
  }

  get moving(): boolean {
    return this.target !== null;
  }

  jumpTo(target: CameraState): void {
    this.target = target;
    this.jump = { from: this.opts.get(), start: this.now() };
    this.schedule();
  }

  track(target: CameraState): void {
    this.target = target;
    this.schedule();
  }

  stop(): void {
    if (this.frame !== null) this.cancelRaf(this.frame);
    this.frame = null;
    this.target = null;
    this.jump = null;
  }

  private schedule(): void {
    if (this.frame === null) this.frame = this.raf((now) => this.step(now));
  }

  private step(now: number): void {
    this.frame = null;
    const target = this.target;
    if (!target) return;
    let done: boolean;
    if (this.jump) {
      const t = Math.min(1, (now - this.jump.start) / this.duration);
      this.opts.set(blendCamera(this.jump.from, target, easeOutCubic(t)));
      done = t >= 1;
      if (done) this.jump = null;
    } else {
      const current = this.opts.get();
      // Relative to eye distance, so the threshold works at any scale.
      const scale = Math.hypot(...target.position.map((p, i) => p - target.focalPoint[i])) || 1;
      done = cameraDistance(current, target) / scale < this.epsilon;
      this.opts.set(done ? target : blendCamera(current, target, this.rate));
    }
    if (done) {
      this.target = null;
      this.opts.onSettle?.();
    } else {
      this.schedule();
    }
  }
}
