/**
 * 3Dconnexion SpaceMouse input over WebHID (Chrome, Edge and the desktop app; not Firefox or
 * Safari). The device sends six axes as little-endian int16: older models as report 1
 * (translation) and report 2 (rotation), newer ones as report 1 with all six. Report 3 holds the
 * buttons. Values run to about ±350.
 *
 * Device axes (HID): x right, y toward you, z down; rotations about those. They become
 * navigation rates: push to fly, tilt the cap forward or back to tilt the view, twist to turn.
 * Roll is ignored, so the horizon stays level.
 */
import { NO_RATES, type Rates } from './navigator';

export const VENDOR_IDS = [0x256f, 0x046d] as const;
/** Generic Desktop page, multi-axis controller: what a SpaceMouse reports itself as. */
export const USAGE_PAGE = 0x01;
export const USAGE = 0x08;
export const FULL_SCALE = 350;

export interface Axes {
  tx: number;
  ty: number;
  tz: number;
  rx: number;
  ry: number;
  rz: number;
}

export const ZERO_AXES: Axes = { tx: 0, ty: 0, tz: 0, rx: 0, ry: 0, rz: 0 };

export interface DeviceState {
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

export interface SpaceMouseSettings {
  /** Multiplies every rate. */
  sensitivity: number;
  /** Fraction of full scale ignored around rest. */
  deadZone: number;
  /** Flip a rate's direction, for devices or tastes that differ. */
  invert: Partial<Record<'forward' | 'right' | 'up' | 'turn' | 'tilt', boolean>>;
}

export const DEFAULT_SETTINGS: SpaceMouseSettings = { sensitivity: 1, deadZone: 0.06, invert: {} };

/** Shapes an axis: dead zone, then a curve that leaves fine control near rest. */
function shape(raw: number, deadZone: number): number {
  const v = Math.max(-1, Math.min(1, raw / FULL_SCALE));
  const a = Math.abs(v);
  if (a <= deadZone) return 0;
  const t = (a - deadZone) / (1 - deadZone);
  return Math.sign(v) * t * t;
}

export function ratesFromAxes(axes: Axes, settings: SpaceMouseSettings = DEFAULT_SETTINGS): Rates {
  const s = (raw: number, key: keyof SpaceMouseSettings['invert']) =>
    shape(raw, settings.deadZone) * settings.sensitivity * (settings.invert[key] ? -1 : 1);
  return {
    ...NO_RATES,
    forward: s(-axes.ty, 'forward'),
    right: s(axes.tx, 'right'),
    up: s(-axes.tz, 'up'),
    turn: s(axes.rz, 'turn'),
    tilt: s(-axes.rx, 'tilt'),
  };
}

export function readSettings(raw: unknown): SpaceMouseSettings {
  const o = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  const inv = typeof o.invert === 'object' && o.invert !== null ? (o.invert as Record<string, unknown>) : {};
  const invert: SpaceMouseSettings['invert'] = {};
  for (const k of ['forward', 'right', 'up', 'turn', 'tilt'] as const) if (inv[k] === true) invert[k] = true;
  return { sensitivity: num(o.sensitivity, 0.1, 5, 1), deadZone: num(o.deadZone, 0, 0.5, 0.06), invert };
}

/** The parts of WebHID used here; TypeScript's DOM types do not have it yet. */
interface HidInputReportEvent extends Event {
  reportId: number;
  data: DataView;
}
export interface HidDevice extends EventTarget {
  opened: boolean;
  productName: string;
  vendorId: number;
  open(): Promise<void>;
  close(): Promise<void>;
}
interface Hid extends EventTarget {
  getDevices(): Promise<HidDevice[]>;
  requestDevice(options: { filters: { vendorId?: number; usagePage?: number; usage?: number }[] }): Promise<HidDevice[]>;
}

export function webHid(): Hid | null {
  const nav = globalThis.navigator as (Navigator & { hid?: Hid }) | undefined;
  return nav?.hid ?? null;
}

const FILTERS = VENDOR_IDS.map((vendorId) => ({ vendorId, usagePage: USAGE_PAGE, usage: USAGE }));

/**
 * One connected SpaceMouse. Reports become rates through `onRates`; raw axes go to `onAxes` for
 * a readout. Rates drop to zero when the page is hidden or the device goes away.
 */
export class SpaceMouse {
  private device: HidDevice | null = null;
  private state: DeviceState = { axes: { ...ZERO_AXES }, buttons: 0 };
  settings: SpaceMouseSettings = DEFAULT_SETTINGS;
  onRates: (r: Rates) => void = () => undefined;
  onAxes: (a: Axes, buttons: number) => void = () => undefined;
  onConnection: (name: string | null) => void = () => undefined;

  /** A button went down: its bit number (0 is the left button). */
  onButton: (button: number) => void = () => undefined;

  private readonly report = (e: Event) => {
    const { reportId, data } = e as HidInputReportEvent;
    const before = this.state.buttons;
    this.state = readReport(this.state, reportId, data);
    const pressed = this.state.buttons & ~before;
    for (let b = 0; b < 32; b++) if (pressed & (1 << b)) this.onButton(b);
    this.onAxes(this.state.axes, this.state.buttons);
    this.onRates(document.hidden ? NO_RATES : ratesFromAxes(this.state.axes, this.settings));
  };
  private readonly visibility = () => {
    if (document.hidden) this.onRates(NO_RATES);
  };
  private readonly disconnected = (e: Event) => {
    if ((e as Event & { device?: HidDevice }).device === this.device) void this.disconnect();
  };

  get name(): string | null {
    return this.device?.productName ?? null;
  }

  /** Asks the user to pick a device (must run in a click handler). */
  async request(): Promise<boolean> {
    const hid = webHid();
    if (!hid) return false;
    const [device] = await hid.requestDevice({ filters: FILTERS });
    return device ? this.connect(device) : false;
  }

  /** Reconnects a device the user granted before, if one is plugged in. */
  async reconnect(): Promise<boolean> {
    const hid = webHid();
    if (!hid) return false;
    const device = (await hid.getDevices()).find((d) => (VENDOR_IDS as readonly number[]).includes(d.vendorId));
    return device ? this.connect(device) : false;
  }

  private async connect(device: HidDevice): Promise<boolean> {
    await this.disconnect();
    if (!device.opened) await device.open();
    this.device = device;
    device.addEventListener('inputreport', this.report);
    webHid()?.addEventListener('disconnect', this.disconnected);
    document.addEventListener('visibilitychange', this.visibility);
    this.onConnection(device.productName);
    return true;
  }

  async disconnect(): Promise<void> {
    const device = this.device;
    if (!device) return;
    this.device = null;
    device.removeEventListener('inputreport', this.report);
    webHid()?.removeEventListener('disconnect', this.disconnected);
    document.removeEventListener('visibilitychange', this.visibility);
    this.state = { axes: { ...ZERO_AXES }, buttons: 0 };
    this.onRates(NO_RATES);
    this.onConnection(null);
    if (device.opened) await device.close().catch(() => undefined);
  }
}
