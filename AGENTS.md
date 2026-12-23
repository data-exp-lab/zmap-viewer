# AGENTS.md

Instructions for AI coding agents working in this repository. Read `README.md` for what the viewer does.

## Project

A vtk.js + Vue 3 + TypeScript viewer for ZMAP structure surfaces, built with Vite and tested with vitest. Node v24 and npm 11.

- `src/data/`: dataset loading: `layout.json` types and validation (`layout.ts`), fetching (`dataset.ts`), folders opened in the browser (`droppedFiles.ts`), data types that plugins contribute (`dataTypes.ts`; the built-in point table in `pointTable.ts` point shapefiles in `shapefilePoints.ts` and multipatch ones in `shapefileMesh.ts`; see `docs/data-plugins.md`). The grid, its readers, ZMAP and drilled-hole tables are in `@data-exp-lab/formats`.
- `src/model/`: the viewer document, framework-free and without vtk.js: its types, defaults and validation (`document.ts`, matching `schemas/viewer-document.schema.json`), the store that applies changes (`store.ts`), document diffs (`diff.ts`), and saved views and view links (`viewFile.ts`).
- `src/analysis/`: operations on data: selections applied as masks over grid nodes and points (`select.ts`), contour lines (`contours.ts`).
- `packages/`: npm workspaces meant to be reused outside this viewer, each `@data-exp-lab/<name>`: `core` (vector and box types, guards), `spacemouse` (WebHID driver; `/electron` helpers), `navigation` (map-style camera maths, gestures, motion, six-axis mapping; `/vtk` adapter), `formats` (regular grids, ZMAP, grid readers, checked grids, drilled-hole tables), `tables` (typed columns from delimited text, column roles, Apache Arrow), `catalog` (STAC and Girder catalog search by region, untrusted items checked; see `docs/catalog.md` and `docs/girder.md`), `geo` (CRS and datums, rasters, GeoTIFF and COG tiles, view footprints and tile planning, selections, GeoJSON), `layers` (layer kinds and data, draping, image meshes and mosaics, colormaps and color scales, point and hole geometry, picking maths; `/vtk`: the vtk.js view of each layer kind), `remote` (the remote layer controller, USGS 3DEP lidar from Entwine Point Tiles). The app's `src/remote/` chooses the services: the ISGS DEM and the Illinois 3DEP index. See `docs/packages.md`.
- `src/geo/`: the dataset's scene CRS (`sceneCrs.ts`). Coordinate systems, rasters, GeoTIFF tiles, footprints, selections and GeoJSON are in `@data-exp-lab/geo`. See `docs/data-types.md` for the groundwork for more data types, selection and analysis.
- `src/commands/`: what runs commands: the binding table for keys and SpaceMouse buttons (`bindings.ts`) and device button presses (`deviceButtons.ts`). The palette is `CommandPalette.vue`; the settings are `settings/ShortcutSettings.vue`.
- `src/sql/`: SQL over the layers' tables with DuckDB-WASM (`database.ts`, locked down before any table goes in; `catalog.ts`, which tables there are; `browserDuckDB.ts`, the browser bundle served from the site). The panel is `SqlPanel.vue`, in the `sql` plugin.
- `src/scene/`: `engine.ts` (the vtk.js views by layer kind are in `@data-exp-lab/layers/vtk`), which keeps every layer in one registry (whatever the origin: dataset, remote, bundled, or `putLayer`), draws the document, records the camera into it, and reports what it derives from the data (load state, legends, remote layer progress) as `EngineStatus`. The layer model is described in `docs/data-types.md`.
- `src/sync/`: replicating the document to other places over a `Transport`: the primary and follower sessions (`session.ts`, tested with the in-memory `MemoryHub` in `transport.ts`) and the Trystero transport.
- `src/python/`: the experimental Python panel: Pyodide on the main thread (`runtime.ts`), the `viewer` module scripts import (`viewer.py`), and the downloaded script (`session.ts`). `PythonPanel.vue` hosts it with CodeMirror; `src/plugins/python.ts` makes it a plugin that the app passes to `ZmapScene`, so the widget does not bundle it.
- `src/widget/`: the Jupyter widget's entry (`index.ts`) and its message protocol with Python (`protocol.ts`). `vite.widget.config.ts` builds it into `python/src/zmap_viewer/static/` (never committed).
- `python/`: the `zmap_viewer` package (anywidget): `widget.py` mirrors the document and validates every message from the browser against the schema; `dataset.py` picks a folder's files by the layout rules; `grids.py` writes NumPy arrays as ZMAP. Tests: `cd python && uv run --group dev pytest`.
- `src/components/`: Vue UI only. `ZmapScene.vue` hosts the engine and lays out the workbench: the toolbar (`AppToolbar.vue`), the side panels and bottom dock (`panels/`), the navigation overlay and minimap, and the settings (`SettingsDialog.vue`, sections in `settings/`). Panels read the document and the engine status and change the document only through the store. `FollowerView.vue` and `ShareControls.vue` are the sharing UI.
- `src/plugins/`: what the workbench shows comes from plugins: panels, toolbar commands and settings sections (`types.ts`, `registry.ts`). The viewer's own are in `builtin.ts`. See `docs/plugins.md`. A new tool is a plugin, not a button added to a component.
- `src/settings.ts`: the person's preferences (navigation, speed, what new datasets start with, panel layout, plugins turned off), kept in localStorage and never in the document.

Changes to what a person can set go in the document (and its schema), not in component state. Anything derived from data stays out of it.
- `scripts/`: Node-side tooling run with `tsx`: the Vite dataset plugin and the synthetic dataset generator (`make-synthetic.ts`, `lib/synthetic.ts`).
- `.agent-queue/`: this project's settings for [agent-queue](https://github.com/chrishavlin/agent-queue), which runs agents unattended on GitHub issues labelled `agents: ready`: the setup command, test gate, allowed tools and unreadable directories (`config.sh`), and extra instructions for those agents (`rules.md`). Real dataset paths never go in it; they belong in the machine's own config.
- `desktop/`: the Electron desktop app, its own npm package (`desktop/README.md`). It must never contain data.
- `Dockerfile`, `compose.yaml`, `deploy/`: the internal deployment, a Caddy container serving a synthetic-data build at `/viewer/` to listed networks (`docs/deployment.md`). Real hostnames, addresses and emails go only in the gitignored `deploy/Caddyfile`.
- `data-sources.yaml`: every data input and output. Update it when you add a data source.

## Packages

Code in `packages/` must stand alone; `scripts/packageBoundaries.test.ts` enforces it:
- a package imports only its own files (by file name: `./grid.ts`) and the packages listed in its `package.json` (sibling packages at their exact version), never `src/`, nor Node built-ins outside tests;
- vtk.js and other optional peers only under the subpath that exports them (`src/vtk/` for `./vtk`);
- the app imports packages by name and only through their `exports`.

Packages are TypeScript source (`exports` point at `src/`), typechecked by `packages/tsconfig.json` without Vite or Node types. When code that another project could use is renderer- or app-neutral, put it in a package rather than `src/`.

## Commands

```bash
npm test                    # vitest, all tests
npx vitest run <file>       # one test file
npm run typecheck           # vue-tsc
npm run build               # vue-tsc + vite build into dist/
npm run synth               # regenerate .synthetic/ (the default dataset)
```

Before you finish, run the tests you touched and `npm run typecheck`.

## Conventions

- TypeScript strict mode; no `any` unless a library forces it. Keep modules small and pure where possible, with DOM and vtk.js access at the edges so the logic is unit-testable in Node.
- Tests sit next to the code as `*.test.ts`. Unit tests never touch the network: inject `fetch` (as `loadDataset` does) and use fixtures written in the test or committed under `__fixtures__/`.
- UI: build dialogs, menus, popovers, listboxes and tabs from Reka UI's headless components, styled with the theme variables; no styled component kits. See `docs/ui-toolkit.md`.
- Comment only logic that is not obvious from the code. No comments that narrate the change.
- Dependencies: add them with `npm install <pkg>` (or `--save-dev`), commit `package.json` and `package-lock.json` together, and give the reason in your handoff.
- Python is used for the `python/` package and for small one-off fixture scripts, run with `uv run --with <pkg> ...` (or `uv run --project python ...` when they use the package). Commit the script next to its output. Python tests follow the same data rules: fixtures written in the test or committed, never a real dataset.
- Messages between the widget and Python are untrusted in both directions: validate against the schema, and never let a message name a file.

## Data rules (required)

The project's real dataset is restricted: it may not be given to AI assistants. The repository is set up so that you never need it.

- Use only synthetic data: `.synthetic/` (generated by `npm run synth`), test temp directories, fixtures generated in tests or by committed scripts, and public sources named in your task.
- Never open, list or read any other dataset directory, anything outside the repository, or `dist/` (a build can contain copies of restricted data). Never set `DATASET` or run `DATASET=... npm run dev` / `build`.
- Real dataset names, paths, file names and values never go into code, tests, docs or commits.
- If a task seems to need real data, stop and report it as blocked.

