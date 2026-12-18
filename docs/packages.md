# Packages

Parts of the viewer that other projects may use live in `packages/` as npm workspaces named `@data-exp-lab/<name>`. They stay in this repository while their APIs settle; a package moves to its own repository when it has users elsewhere with their own release schedule (`git subtree split` keeps its history).

| Package | What | Depends on |
| --- | --- | --- |
| `core` | `Vec3`, `Bounds`, `Box`, `Point2`; guards for untrusted values | nothing |
| `spacemouse` | 3Dconnexion SpaceMouse over WebHID: reports, normalized six axes, buttons, connection. `/electron`: choosing and allowing the device in Electron's main process | nothing |
| `formats` | `RegularGrid` and sampling, ZMAP parsing, grid readers by format name, checked grids from untrusted values (Python), drilled-hole tables from CSV (columns found by name, samples and intervals) | `d3-dsv` |
| `geo` | Coordinate systems and datums with proj4 (WKT `.prj`, the NAD27 grid shift, honest reports of what was applied), geo-registered rasters, GeoTIFF and Cloud-Optimized GeoTIFF reading with tiles over HTTP ranges, view footprints, tile planning and a tile cache, selections, GeoJSON in and out | `core`, `formats`, `proj4`, `geotiff` |
| `navigation` | Map-style camera: camera state and domain frame, moves (orbit, look, drag the ground, zoom toward, fly), the gesture controller for mouse, touch and keys, six-axis rates, eased motion. `/vtk`: vtk.js camera, rays and depth picks | `core`; vtk.js (optional, `/vtk` only) |

The SpaceMouse driver does not know about navigation, and navigation does not know about the SpaceMouse: the driver reports axes, `ratesFromSixAxis` maps any six-axis device's axes to camera rates. Navigation talks to the renderer only through `NavigationHost` (camera, ray, pick), so it can serve vtk.js, three.js, Cesium or a 2D map.

## Planned

In this order, each in its own change, with the app working after each:
1. **`vtk-layers`**: the vtk.js views by layer kind, colormaps, draping.
2. **`remote`**: streamed sources (3DEP EPT/LAZ point clouds, DEM) and their planner.
3. **`catalog`**: STAC search and spatial queries.

Staying in the app for now:
- **The viewer document, store and sync:** their shape is this app's.
- **The dataset `layout.json` and its loading:** a convention of this viewer, until another app shares it.
- **The engine:** it is what ties the others together.
- **The plugin workbench:** it can become a package once a second app wants it.

## Working on a package

- Relative imports name the file (`./grid.ts`), so a package also loads in Node-side scripts (tsx) and type-checks under `nodenext`.
- Its `package.json` `exports` point at TypeScript source; there is no build step inside the repository. Publishing will add one (ESM and declarations).
- Tests sit next to the code and run with `npm test`. `packages/tsconfig.json` typechecks the packages' sources without the app's Vite and Node types; `packages/tsconfig.test.json` adds the tests, which may use Node (to read fixtures).
- `scripts/packageBoundaries.test.ts` fails if a package imports the app, a Node built-in outside tests, an undeclared package, or an optional peer outside its subpath; or if the app imports a package by path.
- The desktop app, a separate npm project, takes packages as `file:` dependencies.
