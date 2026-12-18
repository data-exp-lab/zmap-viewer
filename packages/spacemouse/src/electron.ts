/**
 * For Electron's main process, which must choose the device for `navigator.hid.requestDevice` and
 * grant later access itself. Takes Electron's device objects structurally, so it needs no Electron
 * types:
 *
 *   session.on('select-hid-device', (e, details, cb) => { e.preventDefault(); cb(chooseSpaceMouse(details.deviceList)); });
 *   session.setDevicePermissionHandler((d) => d.deviceType === 'hid' && d.origin === APP_ORIGIN && isSpaceMouse(d.device));
 */
import { isSpaceMouse } from './spacemouse.ts';

export { isSpaceMouse };

/** The id of the first SpaceMouse in Electron's device list, or null. */
export function chooseSpaceMouse(devices: readonly { deviceId: string; vendorId: number; name?: string; productName?: string }[]): string | null {
  return devices.find(isSpaceMouse)?.deviceId ?? null;
}
