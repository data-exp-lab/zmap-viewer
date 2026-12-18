/** The parts of WebHID used here; TypeScript's DOM types do not have it yet. */
export interface HidInputReportEvent extends Event {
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

export interface Hid extends EventTarget {
  getDevices(): Promise<HidDevice[]>;
  requestDevice(options: { filters: { vendorId?: number; usagePage?: number; usage?: number }[] }): Promise<HidDevice[]>;
}

/** The browser's WebHID, or null where there is none. */
export function webHid(): Hid | null {
  const nav = globalThis.navigator as (Navigator & { hid?: Hid }) | undefined;
  return nav?.hid ?? null;
}
