/**
 * Six-axis devices (a SpaceMouse, say) as navigation rates: push to fly, lift or press to rise or
 * sink, twist to turn, tilt the cap forward or back to tilt the view. Roll is ignored, so the
 * horizon stays level. Axes are normalized to [-1, 1] by the device's driver, in HID directions:
 * x right, y toward you, z down.
 */
import { isObject } from '@data-exp-lab/core';
import { NO_RATES, type Rates } from './controller.ts';

export interface SixAxis {
  tx: number;
  ty: number;
  tz: number;
  rx: number;
  ry: number;
  rz: number;
}

export type SixAxisRate = 'forward' | 'right' | 'up' | 'turn' | 'tilt';
export const SIX_AXIS_RATES: readonly SixAxisRate[] = ['forward', 'right', 'up', 'turn', 'tilt'];

export interface SixAxisSettings {
  /** Multiplies every rate. */
  sensitivity: number;
  /** Flips a rate's direction, for devices or tastes that differ. */
  invert: Partial<Record<SixAxisRate, boolean>>;
}

export const DEFAULT_SIX_AXIS: Readonly<SixAxisSettings> = { sensitivity: 1, invert: {} };
export const SENSITIVITY_RANGE: [number, number] = [0.1, 5];

export function ratesFromSixAxis(axes: SixAxis, settings: SixAxisSettings = DEFAULT_SIX_AXIS): Rates {
  const s = (v: number, key: SixAxisRate) => v * settings.sensitivity * (settings.invert[key] ? -1 : 1);
  return {
    ...NO_RATES,
    forward: s(-axes.ty, 'forward'),
    right: s(axes.tx, 'right'),
    up: s(-axes.tz, 'up'),
    turn: s(axes.rz, 'turn'),
    tilt: s(-axes.rx, 'tilt'),
  };
}

/** Settings from untrusted JSON (what storage held): anything invalid gets its default. */
export function readSixAxisSettings(raw: unknown): SixAxisSettings {
  const o = isObject(raw) ? raw : {};
  const v = o.sensitivity;
  const [lo, hi] = SENSITIVITY_RANGE;
  const sensitivity = typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : DEFAULT_SIX_AXIS.sensitivity;
  const inv = isObject(o.invert) ? o.invert : {};
  const invert: SixAxisSettings['invert'] = {};
  for (const k of SIX_AXIS_RATES) if (inv[k] === true) invert[k] = true;
  return { sensitivity, invert };
}
