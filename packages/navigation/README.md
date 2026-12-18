# @data-exp-lab/navigation

Map-style camera navigation, as in a globe or map viewer: the camera never rolls, and moves by heading and pitch. Renderer-neutral; a vtk.js adapter is included.

- **Moves** (`orbit`, `look`, `dragGround`, `zoomToward`, `fly`, `orientation`): pure functions on a `CameraState`.
- **`NavigationController`**: gestures (drag the ground, orbit the point under the cursor, look around, zoom toward the cursor, double-click to fly, pinch, keys) and continuous rates from any number of sources. `attachNavigation(element, controller)` feeds it DOM events.
- **`ratesFromSixAxis`**: a six-axis device (such as `@data-exp-lab/spacemouse`) as rates.
- **`CameraMotion`**: eased jumps and tracking. **Domain frame** helpers store a camera independent of the data's coordinates.

The controller reaches the renderer only through a `NavigationHost`:

```ts
const host: NavigationHost = {
  camera, setCamera, animateTo,          // read and write the camera (drawn coordinates)
  ray: (px, py) => …,                    // the ray through a CSS pixel
  pickPoint: async (px, py) => …,        // what is drawn there, or null
  speedScale: () => …,                   // how far a second of flying goes (see `pace`)
  begin() {}, end() {},
};
const controller = new NavigationController(host);
const detach = attachNavigation(canvasParent, controller);
```

With vtk.js, `@data-exp-lab/navigation/vtk` supplies `readCamera`, `writeCamera` and a `VtkViewport` with `ray` and `pick` (the hardware selector with depth). vtk.js is an optional peer dependency, needed only for that subpath.
