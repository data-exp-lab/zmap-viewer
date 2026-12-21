# Packages

Parts of the viewer that other projects may use live in `packages/` as npm workspaces named `@data-exp-lab/<name>`. They stay in this repository while their APIs settle; a package moves to its own repository when it has users elsewhere with their own release schedule (`git subtree split` keeps its history).

| Package | What | Depends on |
| --- | --- | --- |
| `core` | `Vec3`, `Bounds`, `Box`, `Point2`, the `Fetch` loaders take; guards for untrusted values | nothing |
| `spacemouse` | 3Dconnexion SpaceMouse over WebHID: reports, normalized six axes, buttons, connection. `/electron`: choosing and allowing the device in Electron's main process | nothing |
| `formats` | `RegularGrid` and sampling, ZMAP parsing, grid readers by format name, checked grids from untrusted values (Python), drilled-hole tables from CSV (columns found by name, samples and intervals), point and multipatch shapefiles (and which byte ranges to read from a large one), dBASE tables | `core`, `d3-dsv` |
| `geo` | Coordinate systems and datums with proj4 (WKT `.prj`, the NAD27 grid shift, honest reports of what was applied), geo-registered rasters, GeoTIFF and Cloud-Optimized GeoTIFF reading with tiles over HTTP ranges, view footprints, tile planning and a tile cache, selections, GeoJSON in and out | `core`, `formats`, `proj4`, `geotiff` |
| `layers` | What to draw for each kind of layer, renderer-neutral: draping lines and images on height fields, image meshes and tile mosaics, colormap names, color scales and categories, point-cloud statistics and channels, drilled-hole geometry, mesh simplification to an error limit and a worker's message handler for it (the app creates the worker), picking maths. `/vtk`: the vtk.js view of each kind (surface, point cloud colored by elevation or any channel, lines, holes, image, tiled image) and colormap lookup tables | `core`, `formats`, `geo`, `tables`, `meshoptimizer` (loaded on first use); vtk.js (optional, `/vtk` only) |
| `tables` | Columnar tables of samples and points: delimited text read into typed columns (numbers, categories), column roles found by name (x/y/z, lon/lat, depth, id), and Apache Arrow tables for DuckDB, deck.gl and Python (see `docs/data-plugins.md`) | `d3-dsv`, `apache-arrow` (loaded on first use) |
| `catalog` | Searching data catalogs by region, collection, time and kind: STAC APIs and static STAC files, untrusted items checked, footprint and region intersection, query regions from selections, the view and extents (see `docs/catalog.md`) | `core`, `geo` |
| `remote` | Layers fetched for the view: `RemoteSource` and a controller that plans, checks the budget, asks for confirmation and loads; status text. USGS 3DEP lidar from Entwine Point Tiles over any project index: hierarchy and planning, newest-project selection, LAZ decoding in a worker the app creates (`createEptFetcher`, `createHandler`) | `core`, `geo`, `layers`, `laz-perf`, `proj4` |
| `navigation` | Map-style camera: camera state and domain frame, moves (orbit, look, drag the ground, zoom toward, fly), the gesture controller for mouse, touch and keys, six-axis rates, eased motion. `/vtk`: vtk.js camera, rays and depth picks | `core`; vtk.js (optional, `/vtk` only) |

The SpaceMouse driver does not know about navigation, and navigation does not know about the SpaceMouse: the driver reports axes, `ratesFromSixAxis` maps any six-axis device's axes to camera rates. Navigation talks to the renderer only through `NavigationHost` (camera, ray, pick), so it can serve vtk.js, three.js, Cesium or a 2D map.

`layers` follows the same split: what a layer looks like (draped line vertices, an image mesh and its texture, a hole's segments and colors) is computed without a renderer, and `/vtk` turns it into vtk.js actors. Another renderer would add its own subpath next to it.

## Planned

- **Adaptive-mesh data** (octree inversions, locally refined models): not planned; see `docs/amr.md` for how it would fit.
- **A DEM source for any ArcGIS ImageServer:** the DEM layer in `src/remote/dem/` is written for one service (its URL, extent and pixel size); with those as options it can join `remote`.

Staying in the app for now:
- **The viewer document, store and sync:** their shape is this app's.
- **The dataset `layout.json` and its loading:** a convention of this viewer, until another app shares it.
- **The engine:** it is what ties the others together.
- **The minimap and the remote fetch outline:** views of this app's state.
- **Which remote services the app offers:** `src/remote/sources.ts`, with the Illinois 3DEP index and the worker that loads the LAZ decoder (bundler-specific: it imports the `.wasm` with `?url`).
- **The plugin workbench:** it can become a package once a second app wants it.

## Working on a package

- Relative imports name the file (`./grid.ts`), so a package also loads in Node-side scripts (tsx) and type-checks under `nodenext`.
- Its `package.json` `exports` point at TypeScript source; there is no build step inside the repository. Publishing will add one (ESM and declarations).
- Tests sit next to the code and run with `npm test`. `packages/tsconfig.json` typechecks the packages' sources without the app's Vite and Node types; `packages/tsconfig.test.json` adds the tests, which may use Node (to read fixtures).
- `scripts/packageBoundaries.test.ts` fails if a package imports the app, a Node built-in outside tests, an undeclared package, or an optional peer outside its subpath; or if the app imports a package by path.
- The desktop app, a separate npm project, takes packages as `file:` dependencies.
