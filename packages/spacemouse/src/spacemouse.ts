/**
 * 3Dconnexion SpaceMouse input over WebHID (Chrome, Edge and Electron; not Firefox or Safari). The
 * device sends six axes as little-endian int16: older models as report 1 (translation) and report
 * 2 (rotation), newer ones as report 1 with all six. Report 3 holds the buttons. Values run to
 * about ±350.
 *
 * Device axes (HID): x right, y toward you, z down; rotations about those. This module reports
 * them as they are, normalized to [-1, 1] with a dead zone and a gentle curve near rest. What they
 * mean (flying a camera, turning a model) is up to the application.
 */

export const VENDOR_IDS = [0x256f, 0x046d] as const;
/** Generic Desktop page, multi-axis controller: what a SpaceMouse reports itself as. */
export const USAGE_PAGE = 0x01;
export const USAGE = 0x08;
export const FULL_SCALE = 350;
export const DEFAULT_DEAD_ZONE = 0.06;

/** The six axes: translations along x, y, z and rotations about them. */
export interface Axes {
  tx: number;
  ty: number;
  tz: number;
  rx: number;
  ry: number;
  rz: number;
}

export const ZERO_AXES: Readonly<Axes> = { tx: 0, ty: 0, tz: 0, rx: 0, ry: 0, rz: 0 };

export interface DeviceState {
  /** Raw values, about ±{@link FULL_SCALE}. */
  axes: Axes;
  buttons: number;
}

/** Applies one input report to the state, returning the new state (the input is left alone). */
export function readReport(state: DeviceState, reportId: number, data: DataView): DeviceState {
  const i16 = (k: number) => (data.byteLength >= 2 * (k + 1) ? data.getInt16(2 * k, true) : 0);
  if (reportId === 1 && data.byteLength >= 12) {
    return { ...state, axes: { tx: i16(0), ty: i16(1), tz: i16(2), rx: i16(3), ry: i16(4), rz: i16(5) } };
  }
  if (reportId === 1 && data.byteLength >= 6) return { ...state, axes: { ...state.axes, tx: i16(0), ty: i16(1), tz: i16(2) } };
  if (reportId === 2 && data.byteLength >= 6) return { ...state, axes: { ...state.axes, rx: i16(0), ry: i16(1), rz: i16(2) } };
  if (reportId === 3 && data.byteLength >= 1) {
    let buttons = 0;
    for (let k = 0; k < Math.min(4, data.byteLength); k++) buttons |= data.getUint8(k) << (8 * k);
    return { ...state, buttons: buttons >>> 0 };
  }
  return state;
}

/** Shapes one raw value: to [-1, 1], then a dead zone, then a curve that leaves fine control near rest. */
export function shapeAxis(raw: number, deadZone = DEFAULT_DEAD_ZONE): number {
  const v = Math.max(-1, Math.min(1, raw / FULL_SCALE));
  const a = Math.abs(v);
  if (a <= deadZone) return 0;
  const t = (a - deadZone) / (1 - deadZone);
  return Math.sign(v) * t * t;
}

/** Every axis shaped by {@link shapeAxis}. */
export function normalizeAxes(raw: Axes, deadZone = DEFAULT_DEAD_ZONE): Axes {
  return {
    tx: shapeAxis(raw.tx, deadZone),
    ty: shapeAxis(raw.ty, deadZone),
    tz: shapeAxis(raw.tz, deadZone),
    rx: shapeAxis(raw.rx, deadZone),
    ry: shapeAxis(raw.ry, deadZone),
    rz: shapeAxis(raw.rz, deadZone),
  };
}

/** 3Dconnexion's own vendor id, or Logitech's (older models) with a 3Dconnexion name. */
export function isSpaceMouse(d: { vendorId: number; name?: string; productName?: string }): boolean {
  const name = d.productName ?? d.name ?? '';
  return d.vendorId === 0x256f || (d.vendorId === 0x046d && /space|3dconnexion/i.test(name));
}
