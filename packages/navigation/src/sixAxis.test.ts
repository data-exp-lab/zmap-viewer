import { describe, expect, it } from 'vitest';
import { DEFAULT_SIX_AXIS, ratesFromSixAxis, readSixAxisSettings, type SixAxis } from './sixAxis.ts';

const ZERO: SixAxis = { tx: 0, ty: 0, tz: 0, rx: 0, ry: 0, rz: 0 };

describe('ratesFromSixAxis', () => {
  it('maps pushes to flying and twists and tilts to turning, without roll', () => {
    expect(ratesFromSixAxis({ tx: 1, ty: -1, tz: -1, rx: -1, ry: 1, rz: 1 })).toEqual({ forward: 1, right: 1, up: 1, turn: 1, tilt: 1, zoom: 0 });
  });

  it('applies sensitivity and inversions', () => {
    const r = ratesFromSixAxis({ ...ZERO, tx: 1, rz: 1 }, { sensitivity: 2, invert: { turn: true } });
    expect(r.right).toBe(2);
    expect(r.turn).toBe(-2);
  });
});

describe('readSixAxisSettings', () => {
  it('keeps valid stored settings and drops the rest', () => {
    expect(readSixAxisSettings({ sensitivity: 99, deadZone: 0.2, invert: { turn: true, roll: true, up: 1 } })).toEqual({ sensitivity: 5, invert: { turn: true } });
    expect(readSixAxisSettings(null)).toEqual(DEFAULT_SIX_AXIS);
  });
});
