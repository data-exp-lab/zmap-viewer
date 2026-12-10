# zmap-viewer

A vtk.js + Vue 3 + TypeScript viewer for structure surfaces stored as ZMAP grids, shown in a single 3D scene in the dataset's native projected coordinates (x, y, z in feet).

## Setup

```bash
conda activate nodedevnew   # Node v24, npm 11
npm install
```

## Data

By default every command works on a **synthetic** dataset in `.synthetic/` (gitignored, never committed). `npm run synth` generates it with `scripts/make-synthetic.ts`: 8 ZMAP grids `grids/layer_1_top` … `grids/layer_8_top` (shallowest first), an invented projection file `projection/synthetic_tm.prj` (WGS84 transverse Mercator in US feet, centred on the grid), and `layout.json`. Its content is invented; the default location was chosen to roughly coincide with the Illinois Basin. The default 80×95 grid at 24000 ft spans about 91.9–84.9 W and 36.1–42.4 N, and the bowl is deepest in southern Illinois / western Kentucky (about 88.1 W, 38.0 N). To move it, change `SCENE_CENTER` and `SCENE_DEPOCENTER` in `scripts/lib/synthetic.ts`. The data is a tilted basin bowl, stacked surfaces and empty nodes outside an invented boundary. Output is deterministic.

### Dataset layout files

Every dataset directory has a `layout.json` that says which grid files it has, with each surface's id, display name and color, plus the projection file. The viewer reads `layout.json` and the ZMAP grids it lists directly, so names in the viewer always come from the dataset.

```json
{
  "gridDir": "grids",
  "surfaces": [
    { "id": "layer_1_top", "label": "Layer 1 top", "file": "layer_1_top", "color": "#4e79a7" }
  ],
  "prjPath": "projection/synthetic_tm.prj",
  "crsName": "Synthetic_Transverse_Mercator"
}
```

The viewer lists surfaces in the order given. A surface can have an optional numeric `"z-order"` key. Surfaces with one come first in the viewer, sorted by it (ties keep list order), and surfaces without one follow in list order. A directory without `layout.json` is rejected. Types and validation are in `src/data/layout.ts`.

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

## Restricted data and AI assistants

PRI ODSC's [AI project guide](https://github.com/PrairieResearchInstitute/pri-ai-project-guide) bars giving AI assistants data covered by a data use agreement or other restriction. The repo is set up so that development and tests never need restricted data:

- Tests generate synthetic data in a temp directory.
- Commands default to `.synthetic/`. Run `DATASET=<dataset dir> npm run dev` (or `build`) on restricted data yourself, outside AI sessions.
- Nothing derived from restricted data (file names, layout files, grid values, statistics) goes into the repo or into an AI session.
