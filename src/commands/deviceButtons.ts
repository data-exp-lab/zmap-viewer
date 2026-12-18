/**
 * Device buttons (the SpaceMouse's), as a stream the viewer listens to: the scene runs what they
 * are bound to, and the shortcut settings can take the next press to bind it. The driver lives
 * with the navigation controls; nothing else needs to know where.
 */
export interface DeviceButton {
  device: 'spacemouse';
  button: number;
}

type Listener = (press: DeviceButton) => void;

const listeners = new Set<Listener>();
let capture: ((press: DeviceButton) => void) | null = null;

/** A press goes to a pending {@link captureNextButton} if there is one, else to every listener. */
export function emitDeviceButton(press: DeviceButton): void {
  if (capture) {
    const take = capture;
    capture = null;
    take(press);
    return;
  }
  for (const l of listeners) l(press);
}

export function onDeviceButton(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The next press, which runs nothing. Resolves null if cancelled with the returned function. */
export function captureNextButton(): { press: Promise<DeviceButton | null>; cancel: () => void } {
  let resolve!: (p: DeviceButton | null) => void;
  const press = new Promise<DeviceButton | null>((r) => (resolve = r));
  capture?.({ device: 'spacemouse', button: -1 });
  const mine = (p: DeviceButton): void => resolve(p.button < 0 ? null : p);
  capture = mine;
  return {
    press,
    cancel: () => {
      if (capture === mine) capture = null;
      resolve(null);
    },
  };
}
