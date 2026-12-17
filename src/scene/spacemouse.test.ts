import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, FULL_SCALE, ratesFromAxes, readReport, readSettings, ZERO_AXES, type DeviceState } from './spacemouse';

const view = (...values: number[]) => {
  const d = new DataView(new ArrayBuffer(values.length * 2));
  values.forEach((v, k) => d.setInt16(2 * k, v, true));
  return d;
};
const rest: DeviceState = { axes: { ...ZERO_AXES }, buttons: 0 };

describe('readReport', () => {
  it('reads split translation and rotation reports', () => {
    const t = readReport(rest, 1, view(10, -20, 30));
    const both = readReport(t, 2, view(-1, 2, -350));
    expect(both.axes).toEqual({ tx: 10, ty: -20, tz: 30, rx: -1, ry: 2, rz: -350 });
    expect(rest.axes.tx).toBe(0);
  });

  it('reads one report with all six axes', () => {
    expect(readReport(rest, 1, view(1, 2, 3, 4, 5, 6)).axes).toEqual({ tx: 1, ty: 2, tz: 3, rx: 4, ry: 5, rz: 6 });
  });

  it('reads buttons and ignores other reports', () => {
    const d = new DataView(new Uint8Array([0b10, 0]).buffer);
    expect(readReport(rest, 3, d).buttons).toBe(2);
    expect(readReport(rest, 7, view(1, 2, 3))).toBe(rest);
  });
});

describe('ratesFromAxes', () => {
  it('maps pushes to flying and twists and tilts to turning, without roll', () => {
    const r = ratesFromAxes({ tx: FULL_SCALE, ty: -FULL_SCALE, tz: -FULL_SCALE, rx: -FULL_SCALE, ry: FULL_SCALE, rz: FULL_SCALE });
    expect(r).toEqual({ forward: 1, right: 1, up: 1, turn: 1, tilt: 1, zoom: 0 });
  });

  it('ignores the dead zone and is gentle near rest', () => {
    expect(ratesFromAxes({ ...ZERO_AXES, tx: 15 }).right).toBe(0);
    const half = ratesFromAxes({ ...ZERO_AXES, tx: FULL_SCALE / 2 }).right;
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(0.3);
    expect(ratesFromAxes({ ...ZERO_AXES, tx: 5000 }).right).toBe(1);
  });

  it('applies sensitivity and inversions', () => {
    const r = ratesFromAxes({ ...ZERO_AXES, tx: FULL_SCALE, rz: FULL_SCALE }, { ...DEFAULT_SETTINGS, sensitivity: 2, invert: { turn: true } });
    expect(r.right).toBe(2);
    expect(r.turn).toBe(-2);
  });
});

describe('readSettings', () => {
  it('keeps valid stored settings and drops the rest', () => {
    expect(readSettings({ sensitivity: 99, deadZone: 'x', invert: { turn: true, roll: true, up: 1 } })).toEqual({ sensitivity: 5, deadZone: 0.06, invert: { turn: true } });
    expect(readSettings(null)).toEqual(DEFAULT_SETTINGS);
  });
});
