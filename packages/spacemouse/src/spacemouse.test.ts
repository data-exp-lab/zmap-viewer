import { describe, expect, it } from 'vitest';
import { FULL_SCALE, isSpaceMouse, normalizeAxes, readReport, shapeAxis, ZERO_AXES, type DeviceState } from './spacemouse.ts';
import { chooseSpaceMouse } from './electron.ts';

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

describe('shapeAxis', () => {
  it('ignores the dead zone, is gentle near rest and stops at full scale', () => {
    expect(shapeAxis(15)).toBe(0);
    const half = shapeAxis(FULL_SCALE / 2);
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(0.3);
    expect(shapeAxis(5000)).toBe(1);
    expect(shapeAxis(-5000)).toBe(-1);
    expect(shapeAxis(FULL_SCALE / 2, 0.6)).toBe(0);
  });

  it('shapes all six axes, keeping their signs', () => {
    expect(normalizeAxes({ tx: FULL_SCALE, ty: -FULL_SCALE, tz: 0, rx: 0, ry: 0, rz: -FULL_SCALE })).toEqual({ tx: 1, ty: -1, tz: 0, rx: 0, ry: 0, rz: -1 });
  });
});

describe('device matching', () => {
  it('takes 3Dconnexion devices, and Logitech ones only by name', () => {
    expect(isSpaceMouse({ vendorId: 0x256f, name: 'SpaceMouse Compact' })).toBe(true);
    expect(isSpaceMouse({ vendorId: 0x046d, productName: 'SpaceNavigator' })).toBe(true);
    expect(isSpaceMouse({ vendorId: 0x046d, name: 'USB Receiver' })).toBe(false);
    expect(isSpaceMouse({ vendorId: 0x1234 })).toBe(false);
  });

  it('chooses the first SpaceMouse in an Electron device list', () => {
    const devices = [
      { deviceId: 'a', vendorId: 0x046d, name: 'Keyboard' },
      { deviceId: 'b', vendorId: 0x256f, name: 'SpaceMouse' },
    ];
    expect(chooseSpaceMouse(devices)).toBe('b');
    expect(chooseSpaceMouse([])).toBeNull();
  });
});
