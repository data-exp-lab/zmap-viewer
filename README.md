# zmap-viewer

[![CI](https://github.com/data-exp-lab/zmap-viewer/actions/workflows/ci.yml/badge.svg)](https://github.com/data-exp-lab/zmap-viewer/actions/workflows/ci.yml)

CI runs typecheck, tests and a build (on synthetic data) for every push to `main` and every pull request.

A vtk.js + Vue 3 + TypeScript viewer for structure surfaces stored as ZMAP grids, shown in a single 3D scene in the dataset's native projected coordinates.

## Setup

```bash
npm install
```

(tested with Node v24, npm 11 )

## Data

By default every command works on a **synthetic** dataset in `.synthetic/` (gitignored, never committed). `npm run synth` generates it with `scripts/make-synthetic.ts`: 8 ZMAP grids `grids/layer_1_top` … `grids/layer_8_top` (shallowest first), an invented projection file `projection/synthetic_tm.prj` (WGS84 transverse Mercator in US feet, centred on the grid), and `layout.json`. Its content is invented; the default location was chosen to roughly coincide with the Illinois Basin. The default 80×95 grid at 3000 ft (about 72 × 86 km) spans about 88.72–87.88 W and 38.91–39.69 N, inside the coverage of the ISGS statewide DEM, and the bowl is deepest at about 88.4 W, 39.15 N. To move it, change `SCENE_CENTER` and `SCENE_DEPOCENTER` in `scripts/lib/synthetic.ts`. The data is a tilted basin bowl, stacked surfaces and empty nodes outside an invented boundary. Output is deterministic.

### Dataset layout files

Every dataset directory has a `layout.json` that says which grid files it has, with each surface's id, display name and color, plus the projection file. The viewer reads `layout.json` and the ZMAP grids it lists directly, so names in the viewer always come from the dataset.

```json
{
  "gridDir": "grids",
  "surfaces": [
    { "id": "layer_1_top", "label": "Layer 1 top", "file": "layer_1_top", "color": "#4e79a7" }
  ],
  "prjPath": "projection/synthetic_tm.prj"
}
```

The viewer lists surfaces in the order given. A surface can have an optional numeric `"z-order"` key. Surfaces with one come first in the viewer, sorted by it (ties keep list order), and surfaces without one follow in list order. Without `surfaces` (directory mode), every ZMAP file in `gridDir` that parses is loaded, shallowest first by mean elevation, with ids, labels and colors made up from the file names; files that do not parse are skipped and reported. A directory with no `layout.json` works the same way if it holds exactly one `.prj`: its grids are the files next to it. Listing `surfaces` loads only those. Types and validation are in `src/data/layout.ts`.

### How the viewer gets the data

There is no conversion step. A Vite plugin (`scripts/dataset-plugin.ts`) serves one dataset directory at `/data/`: `.synthetic/` by default, or the directory in the `DATASET` environment variable. The browser fetches `layout.json`, parses each ZMAP grid with `src/data/zmap.ts` and computes z ranges itself. `npm run build` copies `layout.json`, the projection file and the listed grids into `dist/data/`, so a build carries the restrictions of the dataset it was built from.

A restricted dataset is read only when you name its directory with `DATASET` (see [Restricted data and AI assistants](#restricted-data-and-ai-assistants)); its `layout.json` lives with the data, never in the repo. See [`data-sources.yaml`](data-sources.yaml).

## Run

```bash
npm run synth           # (re)generate .synthetic/; --nx, --ny, --spacing
npm run dev             # dev server, viewing .synthetic/
npm run build           # production build into dist/, with the dataset in dist/data/
npm run typecheck       # vue-tsc
npm test                # vitest, synthetic data only

DATASET=<dataset dir> npm run dev   # restricted data: run it yourself
```

### Loading a folder

Drag a dataset folder onto the viewer, or use "Browse…" / "Load folder…", to replace the scene with it. The folder follows the same layout rules as a served dataset (`layout.json` with or without `surfaces`, or no `layout.json` and one `.prj`). Files are read in the browser only: nothing is uploaded. If the folder cannot be resolved, an error is shown and the current scene stays; files that do not parse as ZMAP are listed in the panel. Settings reset on each load.

## Remote layers

Remote layers are point clouds fetched from public services for the area in view, listed under "Remote layers" in the panel. Rows start hidden and need the dataset's `.prj`. The data is downloaded only when you press Fetch, which replaces the row's points. A fetch over the row's suggested budget needs a click on "Fetch anyway". While the DEM row is shown it estimates the size of a fetch for the current view as the camera moves; that estimate is arithmetic and makes no requests. The 3DEP row's estimate reads metadata from S3, so it is made only when you press "Check points in view" (or Fetch); after the view changes the row says the view has not been checked. Rows plan for the ground in view, cut to the area of the dataset's surfaces, at a resolution set by the size of a screen pixel on the ground: zoomed out, a fetch covers the whole dataset area coarsely. A view whose center does not see the ground, or that shows no part of the dataset area, plans nothing. Each row's status has two lines: "Showing:" describes the points loaded by the last fetch (count, memory, and what they are), and the second line says what Fetch would load (points, download size, memory) or why there is nothing to load. A 3DEP download size starts as an upper bound (≤, the uncompressed size) and becomes an estimate (~) once a fetch from that project has measured the compressed size; the measurement is kept in memory for the session.

- **ISGS statewide DEM**: ground elevations in feet from the [ISGS Illinois statewide lidar DEM](https://data.isgs.illinois.edu/arcgis/rest/services/Elevation/IL_Statewide_Lidar_DEM_WGS/ImageServer), one point per requested pixel. Illinois only. The requested pixel size is the size of a screen pixel on the ground times the resolution factor (larger is coarser). The budget is in pixels (default 1,000,000).
- **USGS 3DEP lidar**: lidar points from the [USGS 3D Elevation Program](https://www.usgs.gov/3d-elevation-program) Entwine Point Tile (EPT) data on [AWS Open Data](https://registry.opendata.aws/usgs-lidar/), with elevations converted to feet. Illinois only, from the committed project index `src/remote/ept/il-index.json` (`npm run 3dep-index` rebuilds it). Where survey projects overlap, each place in the view gets the newest project that covers it; an older project fills in only where no newer one does. Tiles are fetched whole, and a coarse tile can cover much more than the view, so points outside the view, or inside a newer chosen project, are dropped after download. The estimate counts the points downloaded, so fewer may be shown. Settings:
  - finest spacing (default 2 m): the smallest point spacing to ask for. Spacing is in ground meters. A view zoomed further out uses the size of a screen pixel on the ground times the resolution factor instead. The octree level this resolves to is shown next to the setting.
  - suggested budget (default 2,000,000 points).
  - ground only (default on): keeps only points classified as ground. The estimate still counts all points. Noise points are always dropped.

  When a view draws on several 3DEP projects, the status lines give their number and years; the Settings section lists each project and its spacing.

Each row has an opacity slider and a colormap menu. Each remote layer colors by its own elevation range (2nd to 98th percentile).

Shown remote layers that have data always share one color range covering all of theirs. With Coloring set to Elevation, "Share color scale with remote layers" (off by default) adds the shown surfaces (zmin to zmax) to that range. It is off because depths between surfaces span hundreds of meters to kilometers, so a shared range washes out the relief of a ground surface. Colormaps stay separate: the surfaces have one colormap menu, under Coloring, and each remote row its own. The checkbox next to "Surfaces" shows or hides every surface at once.

The boundary drape's "Flat, top of data" plane rises above the highest point of the shown remote layers, so lines stay visible over them.

To add a source, implement `RemoteSource` (`src/remote/types.ts`) and add it to `src/remote/sources.ts`.

## Restricted data and AI assistants

The repo is set up so that development and tests never need real data:

- Tests generate synthetic data in a temp directory.
- Commands default to `.synthetic/`. Run `DATASET=<dataset dir> npm run dev` (or `build`) on restricted data yourself, outside AI sessions.
- Nothing derived from restricted data (file names, layout files, grid values, statistics) goes into the repo or into an AI session.
