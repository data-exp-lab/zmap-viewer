import { webHid, type HidDevice, type HidInputReportEvent } from './hid.ts';
import { DEFAULT_DEAD_ZONE, normalizeAxes, readReport, USAGE, USAGE_PAGE, VENDOR_IDS, ZERO_AXES, type Axes, type DeviceState } from './spacemouse.ts';

const FILTERS = VENDOR_IDS.map((vendorId) => ({ vendorId, usagePage: USAGE_PAGE, usage: USAGE }));

/**
 * One connected SpaceMouse. Each report calls `onMotion` with the normalized axes, and `onAxes`
 * with the raw ones (for a readout). Motion drops to zero when the page is hidden or the device
 * goes away, so nothing keeps moving.
 */
export class SpaceMouse {
  private device: HidDevice | null = null;
  private state: DeviceState = { axes: { ...ZERO_AXES }, buttons: 0 };
  /** Fraction of full scale ignored around rest. */
  deadZone = DEFAULT_DEAD_ZONE;
  onMotion: (axes: Axes) => void = () => undefined;
  onAxes: (raw: Axes, buttons: number) => void = () => undefined;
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
    this.onMotion(document.hidden ? { ...ZERO_AXES } : normalizeAxes(this.state.axes, this.deadZone));
  };
  private readonly visibility = () => {
    if (document.hidden) this.onMotion({ ...ZERO_AXES });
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
    this.onMotion({ ...ZERO_AXES });
    this.onConnection(null);
    if (device.opened) await device.close().catch(() => undefined);
  }
}
