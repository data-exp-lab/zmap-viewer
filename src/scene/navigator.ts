/**
 * Map-style navigation input: mouse, wheel, touch, keyboard and continuous devices (a SpaceMouse)
 * turned into camera moves from src/model/navigation.ts. `NavigationController` holds the
 * gestures and needs no DOM; `attachNavigation` feeds it browser events.
 *
 * Mouse: drag to grab and move the ground; right- or Ctrl-drag to orbit about the point under the
 * cursor; middle- or Shift-drag to look around from where the camera is; wheel to zoom toward the
 * cursor; double-click to fly toward a point. Touch: one finger moves the ground; two pinch to
 * zoom, twist to turn and move up or down together to tilt. Keys: W A S D to move, Q E down and
 * up, arrows to turn and tilt, + and - to zoom. Holding Shift speeds up moves from keys and devices.
 */
import type { CameraState } from '../model/camera';
import { dragGround, fly, look, orbit, range, rayAtHeight, zoomToward, type Ray } from '../model/navigation';
import type { Vec3 } from './layers';

export interface NavigationHost {
  /** The camera in drawn coordinates (z exaggerated). */
  camera(): CameraState;
  setCamera(c: CameraState): void;
  /** Eases to a camera (double-click, buttons). */
  animateTo(c: CameraState): void;
  /** The cursor's ray, from CSS pixels measured from the viewport's top-left. */
  ray(px: number, py: number): Ray;
  /** What is drawn under the cursor, in drawn coordinates, or null for background. */
  pickPoint(px: number, py: number): Promise<Vec3 | null>;
  /** A distance that sets the pace of continuous moves: about the eye's height over the data. */
  speedScale(): number;
  /** Whether a double-click here means something else (picking a hole, say), so it is not a fly-to. */
  claimsDoubleClick?(px: number, py: number): boolean;
  /** Called when a gesture starts and when it ends (the camera is recorded then). */
  begin(): void;
  end(): void;
}

export type DragMode = 'pan' | 'orbit' | 'look';

/** Continuous rates in [-1, 1], from keys or a device. */
export interface Rates {
  forward: number;
  right: number;
  up: number;
  /** Turn right (heading grows). */
  turn: number;
  /** Tilt down (pitch grows). */
  tilt: number;
  /** Zoom in toward the focal point. */
  zoom: number;
}

export const NO_RATES: Rates = { forward: 0, right: 0, up: 0, turn: 0, tilt: 0, zoom: 0 };

/** How much faster continuous moves (not turns) go while Shift is held. */
export const BOOST = 4;

export interface NavigationOptions {
  /** Degrees of orbit per pixel dragged. */
  orbitDegPerPx?: number;
  /** Lowest pitch an orbit reaches; negative lets the eye swing below the pivot to look up. */
  minOrbitPitch?: number;
  /** Degrees per second of turning and tilting at full rate. */
  turnRate?: number;
}

interface Drag {
  mode: DragMode;
  px: number;
  py: number;
  /** The point grabbed or orbited about; until the pick returns, a stand-in on the focal plane. */
  anchor: Vec3;
  picked: boolean;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dist = (a: Vec3, b: Vec3): number => Math.hypot(...sub(a, b));
const active = (r: Rates): boolean => Object.values(r).some((v) => v !== 0);

export class NavigationController {
  private drag: Drag | null = null;
  private pinchState: { anchor: Vec3; distance: number; angle: number; my: number } | null = null;
  private wheelTarget: { point: Vec3; until: number } | null = null;
  private wheelTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly rateSources = new Map<string, Rates>();
  private moving = false;
  private readonly opts: Required<NavigationOptions>;

  private readonly host: NavigationHost;

  constructor(host: NavigationHost, opts: NavigationOptions = {}) {
    this.host = host;
    this.opts = { orbitDegPerPx: 0.3, minOrbitPitch: -60, turnRate: 60, ...opts };
  }

  /** A point on the plane of the focal point under the cursor, for when nothing is picked. */
  private standIn(px: number, py: number): Vec3 {
    const c = this.host.camera();
    return rayAtHeight(this.host.ray(px, py), c.focalPoint[2]) ?? c.focalPoint;
  }

  private refine(px: number, py: number, apply: (p: Vec3) => void): void {
    void this.host.pickPoint(px, py).then((p) => p && apply(p), () => undefined);
  }

  startDrag(mode: DragMode, px: number, py: number): void {
    this.endDrag();
    this.host.begin();
    const drag: Drag = { mode, px, py, anchor: mode === 'look' ? this.host.camera().position : this.standIn(px, py), picked: false };
    this.drag = drag;
    if (mode === 'look') return;
    this.refine(px, py, (p) => {
      // A pan grabs the point only if the cursor has not moved yet; an orbit can switch pivots any time.
      if (this.drag !== drag || (mode === 'pan' && (drag.px !== px || drag.py !== py))) return;
      drag.anchor = p;
      drag.picked = true;
    });
  }

  moveDrag(px: number, py: number): void {
    const d = this.drag;
    if (!d) return;
    const [dx, dy] = [px - d.px, py - d.py];
    const c = this.host.camera();
    if (d.mode === 'pan') {
      // Near the horizon, a small move of the cursor is a large move of the ground: cap the step.
      this.host.setCamera(dragGround(c, d.anchor, this.host.ray(px, py), 4 * dist(c.position, d.anchor)));
    } else if (d.mode === 'orbit') {
      const k = this.opts.orbitDegPerPx;
      this.host.setCamera(orbit(c, d.anchor, dx * k, dy * k, this.opts.minOrbitPitch));
    } else {
      // Grab the view: dragging right turns left, as in a panorama.
      const k = c.viewAngle / Math.max(1, this.viewportHeight);
      this.host.setCamera(look(c, -dx * k, -dy * k));
    }
    d.px = px;
    d.py = py;
  }

  endDrag(): void {
    if (!this.drag) return;
    this.drag = null;
    this.host.end();
  }

  get dragging(): DragMode | null {
    return this.drag?.mode ?? null;
  }

  /** CSS pixel height of the viewport, for the look gesture's pace. */
  viewportHeight = 600;

  /** Zoom toward the cursor; `delta` is in wheel pixels (positive zooms out). */
  wheel(px: number, py: number, delta: number, now: number): void {
    if (!this.wheelTarget || now > this.wheelTarget.until) {
      if (!this.wheelTimer) this.host.begin();
      const target = { point: this.standIn(px, py), until: 0 };
      this.wheelTarget = target;
      this.refine(px, py, (p) => {
        if (this.wheelTarget === target) target.point = p;
      });
    }
    this.wheelTarget.until = now + 250;
    const c = this.host.camera();
    const factor = Math.exp(Math.max(-200, Math.min(200, delta)) * 0.0012 * this.speedFactor);
    this.host.setCamera(zoomToward(c, this.wheelTarget.point, factor, range(c) * 1e-3));
    if (this.wheelTimer) clearTimeout(this.wheelTimer);
    this.wheelTimer = setTimeout(() => {
      this.wheelTimer = null;
      this.wheelTarget = null;
      this.host.end();
    }, 250);
  }

  /** Flies toward the point under the cursor, centring it. */
  async flyToward(px: number, py: number): Promise<void> {
    if (this.host.claimsDoubleClick?.(px, py)) return;
    const p = (await this.host.pickPoint(px, py)) ?? this.standIn(px, py);
    const c = this.host.camera();
    const shift = sub(p, c.focalPoint);
    const centred = { ...c, focalPoint: p, position: [c.position[0] + shift[0], c.position[1] + shift[1], c.position[2] + shift[2]] as Vec3 };
    this.host.animateTo(zoomToward(centred, p, 0.5, range(c) * 1e-3));
  }

  /** Two-finger gesture: start with both touch points. */
  startPinch(a: [number, number], b: [number, number]): void {
    this.endDrag();
    this.host.begin();
    const [mx, my] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const state = { anchor: this.standIn(mx, my), distance: Math.hypot(b[0] - a[0], b[1] - a[1]), angle: Math.atan2(b[1] - a[1], b[0] - a[0]), my };
    this.pinchState = state;
    this.refine(mx, my, (p) => {
      if (this.pinchState === state) state.anchor = p;
    });
  }

  movePinch(a: [number, number], b: [number, number]): void {
    const s = this.pinchState;
    if (!s) return;
    const distance = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const my = (a[1] + b[1]) / 2;
    let c = this.host.camera();
    if (distance > 0 && s.distance > 0) c = zoomToward(c, s.anchor, s.distance / distance, range(c) * 1e-3);
    let turn = ((angle - s.angle) * 180) / Math.PI;
    if (turn > 180) turn -= 360;
    if (turn < -180) turn += 360;
    c = orbit(c, s.anchor, -turn, (my - s.my) * this.opts.orbitDegPerPx, this.opts.minOrbitPitch);
    this.host.setCamera(c);
    Object.assign(s, { distance, angle, my });
  }

  endPinch(): void {
    if (!this.pinchState) return;
    this.pinchState = null;
    this.host.end();
  }

  /** Sets one source's continuous rates (keys, a device); all sources add up. */
  setRates(source: string, rates: Rates): void {
    if (active(rates)) this.rateSources.set(source, rates);
    else this.rateSources.delete(source);
    this.requestTicks?.();
  }

  /** Continuous moves (not turns) go `BOOST` times faster while set; `attachNavigation` follows Shift. */
  boosted = false;
  /** The person's speed preference: multiplies flying and wheel zoom. */
  speedFactor = 1;

  /** Set by whatever runs `tick` (see `attachNavigation`), to be told when to start. */
  requestTicks: (() => void) | null = null;

  /** Whether continuous rates are set, so the caller keeps calling `tick`. */
  get wantsTicks(): boolean {
    return this.rateSources.size > 0 || this.moving;
  }

  /** Advances continuous motion by `dt` seconds. */
  tick(dt: number): void {
    const r = { ...NO_RATES };
    for (const s of this.rateSources.values()) for (const k of Object.keys(r) as (keyof Rates)[]) r[k] += s[k];
    if (!active(r)) {
      if (this.moving) {
        this.moving = false;
        this.host.end();
      }
      return;
    }
    if (!this.moving) {
      this.moving = true;
      this.host.begin();
    }
    const step = Math.min(dt, 0.1);
    const speed = this.host.speedScale() * step * this.speedFactor * (this.boosted ? BOOST : 1);
    const deg = this.opts.turnRate * step;
    let c = this.host.camera();
    c = fly(c, r.forward * speed, r.right * speed, r.up * speed);
    c = look(c, r.turn * deg, r.tilt * deg);
    if (r.zoom) c = zoomToward(c, c.focalPoint, Math.exp(-r.zoom * step * 1.5 * (this.boosted ? BOOST : 1)), range(c) * 1e-3);
    this.host.setCamera(c);
  }

  dispose(): void {
    if (this.wheelTimer) clearTimeout(this.wheelTimer);
    this.wheelTimer = null;
    this.drag = null;
    this.pinchState = null;
    this.rateSources.clear();
  }
}

/** The drag a mouse button and its modifier keys start. */
export function dragModeFor(e: { button: number; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): DragMode | null {
  if (e.button === 2 || (e.button === 0 && (e.ctrlKey || e.metaKey))) return 'orbit';
  if (e.button === 1 || (e.button === 0 && e.shiftKey)) return 'look';
  return e.button === 0 ? 'pan' : null;
}

const KEY_RATES: Record<string, [keyof Rates, number]> = {
  KeyW: ['forward', 1],
  KeyS: ['forward', -1],
  KeyD: ['right', 1],
  KeyA: ['right', -1],
  KeyE: ['up', 1],
  KeyQ: ['up', -1],
  ArrowRight: ['turn', 1],
  ArrowLeft: ['turn', -1],
  ArrowDown: ['tilt', 1],
  ArrowUp: ['tilt', -1],
  Equal: ['zoom', 1],
  NumpadAdd: ['zoom', 1],
  Minus: ['zoom', -1],
  NumpadSubtract: ['zoom', -1],
};

/** Rates from the keys held. */
export function keyRates(held: ReadonlySet<string>): Rates {
  const r = { ...NO_RATES };
  for (const code of held) {
    const entry = KEY_RATES[code];
    if (entry) r[entry[0]] += entry[1];
  }
  return r;
}

export function isNavigationKey(code: string): boolean {
  return code in KEY_RATES;
}

/**
 * Binds browser events on `element` to `controller`, and runs its continuous motion. The element
 * takes keyboard focus when clicked. Returns a function that unbinds everything.
 */
export function attachNavigation(element: HTMLElement, controller: NavigationController): () => void {
  const touches = new Map<number, [number, number]>();
  const held = new Set<string>();
  let frame: number | null = null;
  let last = 0;
  if (!element.hasAttribute('tabindex')) element.tabIndex = 0;

  const local = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = element.getBoundingClientRect();
    controller.viewportHeight = r.height;
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const loop = (now: number) => {
    frame = null;
    controller.tick(last ? (now - last) / 1000 : 0);
    last = now;
    if (controller.wantsTicks) frame = requestAnimationFrame(loop);
    else last = 0;
  };
  const kick = () => {
    if (frame === null && controller.wantsTicks) frame = requestAnimationFrame(loop);
  };
  const pinchPoints = (): [[number, number], [number, number]] => {
    const [a, b] = [...touches.values()];
    return [a, b];
  };

  const down = (e: PointerEvent) => {
    element.focus({ preventScroll: true });
    if (e.pointerType === 'touch') {
      touches.set(e.pointerId, local(e));
      element.setPointerCapture(e.pointerId);
      if (touches.size === 1) controller.startDrag('pan', ...local(e));
      else if (touches.size === 2) controller.startPinch(...pinchPoints());
      return;
    }
    const mode = dragModeFor(e);
    if (!mode) return;
    e.preventDefault();
    element.setPointerCapture(e.pointerId);
    controller.startDrag(mode, ...local(e));
  };
  const move = (e: PointerEvent) => {
    if (e.pointerType === 'touch') {
      if (!touches.has(e.pointerId)) return;
      touches.set(e.pointerId, local(e));
      if (touches.size === 2) controller.movePinch(...pinchPoints());
      else if (touches.size === 1) controller.moveDrag(...local(e));
      return;
    }
    controller.moveDrag(...local(e));
  };
  const up = (e: PointerEvent) => {
    if (element.hasPointerCapture(e.pointerId)) element.releasePointerCapture(e.pointerId);
    if (e.pointerType === 'touch') {
      touches.delete(e.pointerId);
      controller.endPinch();
      // Lifting one finger of two goes back to moving the ground with the other.
      if (touches.size === 1) controller.startDrag('pan', ...[...touches.values()][0]);
      else controller.endDrag();
      return;
    }
    controller.endDrag();
  };
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    controller.wheel(...local(e), e.deltaY * scale, performance.now());
  };
  const dblclick = (e: MouseEvent) => {
    if (e.button === 0) void controller.flyToward(...local(e));
  };
  controller.requestTicks = kick;
  const keyChange = (e: KeyboardEvent, isDown: boolean) => {
    if (!isNavigationKey(e.code)) return;
    if (isDown && (e.ctrlKey || e.metaKey || e.altKey)) return;
    e.preventDefault();
    if (isDown) held.add(e.code);
    else held.delete(e.code);
    controller.setRates('keys', keyRates(held));
  };
  // Shift is followed on the whole window, so it boosts a SpaceMouse whatever has focus.
  const shiftChange = (e: KeyboardEvent) => {
    controller.boosted = e.shiftKey;
  };
  const keydown = (e: KeyboardEvent) => keyChange(e, true);
  const keyup = (e: KeyboardEvent) => keyChange(e, false);
  const windowBlur = () => {
    controller.boosted = false;
  };
  const blur = () => {
    held.clear();
    controller.setRates('keys', NO_RATES);
  };
  const noMenu = (e: Event) => e.preventDefault();

  element.addEventListener('pointerdown', down);
  element.addEventListener('pointermove', move);
  element.addEventListener('pointerup', up);
  element.addEventListener('pointercancel', up);
  element.addEventListener('wheel', wheel, { passive: false });
  element.addEventListener('dblclick', dblclick);
  element.addEventListener('keydown', keydown);
  element.addEventListener('keyup', keyup);
  element.addEventListener('blur', blur);
  element.addEventListener('contextmenu', noMenu);
  window.addEventListener('keydown', shiftChange);
  window.addEventListener('keyup', shiftChange);
  window.addEventListener('blur', windowBlur);
  element.style.touchAction = 'none';

  const unbind = () => {
    element.removeEventListener('pointerdown', down);
    element.removeEventListener('pointermove', move);
    element.removeEventListener('pointerup', up);
    element.removeEventListener('pointercancel', up);
    element.removeEventListener('wheel', wheel);
    element.removeEventListener('dblclick', dblclick);
    element.removeEventListener('keydown', keydown);
    element.removeEventListener('keyup', keyup);
    element.removeEventListener('blur', blur);
    element.removeEventListener('contextmenu', noMenu);
    window.removeEventListener('keydown', shiftChange);
    window.removeEventListener('keyup', shiftChange);
    window.removeEventListener('blur', windowBlur);
    controller.boosted = false;
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    controller.requestTicks = null;
  };
  return unbind;
}
