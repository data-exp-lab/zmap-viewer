# @data-exp-lab/spacemouse

3Dconnexion SpaceMouse input over WebHID (Chrome, Edge, Electron). No dependencies, no renderer.

```ts
import { SpaceMouse } from '@data-exp-lab/spacemouse';

const mouse = new SpaceMouse();
mouse.onMotion = (axes) => { /* tx, ty, tz, rx, ry, rz in [-1, 1]; HID directions: x right, y toward you, z down */ };
mouse.onButton = (b) => { /* 0 is the left button */ };
button.onclick = () => mouse.request(); // the browser's device chooser; must be in a click handler
void mouse.reconnect();                  // a device granted before, without asking
```

Motion goes to zero when the page is hidden or the device is unplugged. `normalizeAxes` and `readReport` are pure and can be used without the class.

**Electron.** The main process must pick the device and allow it: see `@data-exp-lab/spacemouse/electron` (`chooseSpaceMouse`, `isSpaceMouse`).

**Linux.** The browser needs read access to the device's `/dev/hidraw*` node; see `docs/navigation.md` in the viewer for a udev rule.

For camera navigation, `ratesFromSixAxis` in `@data-exp-lab/navigation` maps the axes to flying and turning.
