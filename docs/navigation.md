# Navigation

The camera moves like a map, not a trackball: it never rolls, so the horizon stays level, and it
is moved by heading (compass direction) and pitch (angle below the horizon) rather than by free
rotation. The camera may go below a surface and look up, since many layers are underground.

The renderer-neutral parts are the package `@data-exp-lab/navigation` (`packages/navigation/`); the viewer adds the vtk.js glue and the UI.

- `moves.ts`: the camera moves, as pure functions on a camera in drawn
  coordinates (z exaggerated, so a gesture feels the same at any exaggeration): `orbit` about a
  point, `look` from the eye, `dragGround`, `zoomToward`, `fly`, and `orientation` (heading and
  pitch) of a camera.
- `controller.ts`: gestures. `NavigationController` turns mouse, wheel, touch, keys and
  continuous rates into those moves without touching the DOM; `attachNavigation` feeds it browser
  events. Continuous input (keys, a SpaceMouse) arrives as rates from named sources that add up;
  `sixAxis.ts` turns a six-axis device's normalized axes into rates.
- `camera.ts` and `motion.ts`: the camera state, the domain frame it is saved in, and eased moves.
- `vtk/` (`@data-exp-lab/navigation/vtk`): reading and writing a vtk.js camera, the ray through a
  pixel, and depth picks with the hardware selector.
- `SceneEngine` builds the `NavigationHost` the gestures need from those: the ray under a pixel,
  and the point drawn under it (so any layer can be grabbed or orbited). After each move
  it puts the focal point back on what is at the centre of the view, so turns pivot there and
  saved views keep a focal point on the data. `setNavigation('trackball')` restores vtk.js's own
  interaction. The stored camera is unchanged (position, focal point, view-up), so saved views,
  links, sharing and the notebook widget work as before.

## Minimap

`src/components/Minimap.vue` draws the layers from above, north up, fitted to their extents (`src/scene/minimap.ts`). Bundled reference lines are drawn but the map is not fitted to them, nor to the camera, which would shrink the data to a speck from far away; an off-map camera is pinned to the edge. The engine supplies `layerExtents()` (actor bounds; a surface's grid extent with a coarse coverage mask, worked out once per grid; a hole's collar) and `viewOutline()` (the camera's ground position and heading, and the view's corners on a plane at the height of the focal point). `centerOn(x, y)` slides the camera so that it looks at the point, keeping its height and direction.

## Scale bar

`scene.scaleBar` in the document says whether it is shown and where it stands (`at`, scene x and y, or null for the corner of the data). Its shape and labels are worked out in `packages/layers/src/scaleBar.ts` (round stripes for the post, round lengths for the arms in the CRS's unit) and drawn by `ScaleBarLayer`; the engine makes it the first time it is shown. `SceneEngine.scaleBarScreenLabels()` projects the labels to the viewport and thins the post's, and `src/components/ScaleBarLabels.vue` shows them, refreshed through `onFrame`, which calls back at most once a frame after the camera moves, the window resizes or the scene is drawn.

## Measuring

The measured path is part of the document (`measurement`: its points, scene x and y and feet, and the id of the layer each was put on), so it is saved with views and undone like any other change. Whether the tool is on is not: that is `EngineStatus.measure.active`, set with `SceneEngine.setMeasuring`. A click with the tool on asks `measurePointAt(px, py)` for the point under the pixel (exactly on a surface, mesh or point through `pick()`, else on whatever the depth buffer shows) and adds it to the document with `withPoint` (`src/model/measurement.ts`). The engine draws the document's path with `MeasureLayer` and reads it out in `EngineStatus.measure` (`packages/layers/src/measure.ts` works out and formats the lengths). `SceneLabels.vue` draws the dashed path over the scene (`measureScreenPath()`) and each segment's length, and `MeasureCard.vue` is the readout, or the one-line summary when the tool is off.

## SpaceMouse

Read over WebHID, which Chrome, Edge and the desktop app (Electron) have; Firefox and Safari do
not. The driver, `@data-exp-lab/spacemouse` (`packages/spacemouse/`), knows nothing of navigation:
it reports six normalized axes and buttons, and the viewer maps them with `ratesFromSixAxis`. Push or pull the cap to fly level, slide it sideways to move
sideways, lift or press it to rise or sink, twist it to turn, and tilt it forward or back to look
down or up. Roll is ignored. Speed follows the eye's distance from the data plus a twentieth of its
width (`pace`), so flying slows as the data comes near but not to a crawl. Holding Shift flies four times faster (`BOOST`), with the keys or the device; turns keep their pace. The left button faces north and the right button resets the camera. "3D mouse" at the top
right connects it (once; it reconnects after that), sets the speed, and reverses any direction
that feels wrong. Its raw values are shown there.

The axis directions follow the HID convention (x right, y toward you, z down) and have only been
checked against the HID usage tables, not every model. If a direction is wrong on yours, reverse
it there and tell us which, with the raw values.

### Linux

Chrome reads HID devices through `/dev/hidraw*`, which only root can open by default, so WebHID
sees the device but cannot open it. A udev rule gives the logged-in user access:

```
# /etc/udev/rules.d/70-spacemouse.rules
KERNEL=="hidraw*", ATTRS{idVendor}=="256f", TAG+="uaccess"
# Older models use Logitech's vendor id; list their product ids to avoid opening every Logitech device.
KERNEL=="hidraw*", ATTRS{idVendor}=="046d", ATTRS{idProduct}=="c626", TAG+="uaccess"
KERNEL=="hidraw*", ATTRS{idVendor}=="046d", ATTRS{idProduct}=="c627", TAG+="uaccess"
KERNEL=="hidraw*", ATTRS{idVendor}=="046d", ATTRS{idProduct}=="c628", TAG+="uaccess"
KERNEL=="hidraw*", ATTRS{idVendor}=="046d", ATTRS{idProduct}=="c62b", TAG+="uaccess"
```

The file must sort before `73-seat-late.rules`, which is where systemd acts on `uaccess`: the same
rule in a `99-` file does nothing. On a single-user machine, `MODE="0666"` in place of
`TAG+="uaccess"` also works, in any file, but opens the device to every account. Then
`sudo udevadm control --reload-rules && sudo udevadm trigger`, and unplug and replug the
device. `lsusb` shows its ids. `chrome://device-log` shows why a device could not be opened.

If `spacenavd` is running it may hold the device. If WebHID still fails, the desktop app could
read `spacenavd`'s socket in its main process and pass the motion to the page; the controller
already takes rates from any source.
