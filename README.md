# zmap-viewer

[![CI](https://github.com/data-exp-lab/zmap-viewer/actions/workflows/ci.yml/badge.svg)](https://github.com/data-exp-lab/zmap-viewer/actions/workflows/ci.yml)

CI runs typecheck, tests and a build (on synthetic data) for every push to `main` and every pull request.

Every push to `main` also publishes the viewer to GitHub Pages (`.github/workflows/pages.yml`) at https://data-exp-lab.github.io/zmap-viewer/, with the synthetic dataset. The site is public. Anyone can load their own dataset into it by dropping a folder ([Loading a folder](#loading-a-folder)); the files stay in their browser.

A vtk.js + Vue 3 + TypeScript viewer for structure surfaces stored as grids (ZMAP, ESRI ASCII, Surfer, GeoTIFF), shown in a single 3D scene in the dataset's native projected coordinates.

## Setup

```bash
npm install
```

(tested with Node v24, npm 11 )

## Data

By default every command works on a **synthetic** dataset in `.synthetic/` (gitignored, never committed). `npm run synth` generates it with `scripts/make-synthetic.ts`: 8 ZMAP grids `grids/layer_1_top` … `grids/layer_8_top` (shallowest first), an invented projection file `projection/synthetic_tm.prj` (WGS84 transverse Mercator in US feet, centred on the grid), an RGB GeoTIFF in lon/lat `images/synthetic_map.tif` (a colour ramp with a 0.1° graticule, to drape on the surfaces), the same map as a Cloud-Optimized GeoTIFF at ten times the resolution `images/synthetic_map_tiled.tif` (256-pixel tiles and overviews, loaded a tile at a time by range request), two one-band images of an invented anomaly field to colour with a colormap (`images/synthetic_anomaly.tif`, float32, read whole; `images/synthetic_anomaly_tiled.tif`, an int16 COG with nodata), about a hundred drilled holes as CSV tables in `holes/` (`collars.csv` with location, collar elevation, total depth and metadata; `lithology.csv`, intervals whose formation tops are the synthetic surfaces; `gamma.csv`, a log sampled every 10 ft; `survey.csv`, the azimuth and inclination of the few angled holes and the one bent one), about 2,500 samples as a CSV table `points/samples.csv` (x, y, elevation, two assays, a density and the lithology; the points can be coloured by any of these columns), and `layout.json`. Its content is invented; the default location was chosen to roughly coincide with the Illinois Basin. The default 80×95 grid at 3000 ft (about 72 × 86 km) spans about 88.72–87.88 W and 38.91–39.69 N, inside the coverage of the ISGS statewide DEM, and the bowl is deepest at about 88.4 W, 39.15 N. To move it, change `SCENE_CENTER` and `SCENE_DEPOCENTER` in `scripts/lib/synthetic.ts`. The data is a tilted basin bowl, stacked surfaces and empty nodes outside an invented boundary. Output is deterministic.

### Dataset layout files

A dataset directory is described in one of three ways. Grids can be ZMAP, ESRI ASCII (`.asc`), Surfer (`.grd`: text, Surfer 6 or Surfer 7 binary) or single-band GeoTIFF height fields, mixed in one folder; files are recognised by their content, not their names. The viewer reads them as they are, with no conversion step and nothing resampled, so names and values in the viewer always come from the dataset (see [Grid formats and coordinate systems](#grid-formats-and-coordinate-systems)).

1. **`layout.json` listing `surfaces`**: loads only the listed surfaces, each with its id, display name, file and color. This is how to load a subset of a directory's grids.
2. **`layout.json` without `surfaces`**: loads every grid file in `gridDir` that parses (scan rules below). (An empty list is something else: a dataset with no grids, below.)
3. **No `layout.json`**: for a flat directory of grids, shapefiles or both (see [Loading a folder](#loading-a-folder)). The scene's CRS is the one `.prj` at the top level (one not named for another file, see below); without one, it is the CRS the grids name themselves (a GeoTIFF's GeoKeys, or a `.prj` beside a grid).

```json
{
  "$schema": "../schemas/layout.schema.json",
  "gridDir": "grids",
  "surfaces": [
    { "id": "layer_1_top", "label": "Layer 1 top", "file": "layer_1_top", "color": "#4e79a7" }
  ],
  "prjPath": "projection/synthetic_tm.prj"
}
```

The JSON Schema is [`schemas/layout.schema.json`](schemas/layout.schema.json), with a worked example in [`schemas/layout.example.json`](schemas/layout.example.json). Set `"$schema"` to the relative path from the `layout.json` to the schema file (no URL for now) and editors such as VS Code autocomplete keys and underline mistakes. The generated `.synthetic/layout.json` does this; a dataset outside the repo sets its own relative path. Unknown keys are rejected, so a typo like `"zorder"` fails with an error naming the key. The schema cannot catch duplicate surface ids; only the viewer does.

Data that a plugin's data type reads goes under `data`, one layer per entry. The built-in `point-table` type reads a CSV or TSV with one point per row, finding the x/y (or lon/lat) and elevation columns by name. Every other column becomes a channel to colour by. The built-in `shapefile-points` type reads an ESRI point shapefile as published, and every dBASE attribute is a channel:

```json
{ "id": "picks", "label": "Picks", "type": "shapefile-points", "files": ["points/picks.shp", "points/picks.dbf", "points/picks.prj"] }
```

Only the `.shp` is required. A `.prj` in another CRS than the scene's is refused. Options: `unit` (of z, `"ft"` by default, or `"m"`), `z` (a column to use for elevation), `missing` (numbers that mean "no value", by column) and `require` (columns that must have a value for a point to be drawn). See [`docs/data-plugins.md`](docs/data-plugins.md).

The built-in `shapefile-mesh` type reads an ESRI multipatch shapefile (surfaces and bodies) as published, as a mesh layer. Entries that list the same file split it into layers, and the file is read once:

```json
{ "id": "upper", "label": "Upper formation", "type": "shapefile-mesh", "files": ["surfaces/formations.shp", "surfaces/formations.dbf"], "options": { "where": { "NAME": "Upper" }, "color": "#c2a878" } },
{ "id": "lower", "label": "Lower formation", "type": "shapefile-mesh", "files": ["surfaces/formations.shp", "surfaces/formations.dbf"], "options": { "where": { "NAME": "Lower" } } }
```

Options: `unit` (of z, `"ft"` by default, or `"m"`), `where` (column values a feature must have), `color` and `colorBy` (how the layer starts), and `simplify`. A `.shp` over 200 MB is refused unless the entry has `simplify`, the largest error allowed in feet (50 is a sensible value): the file, with its `.shx` listed, is then read feature by feature and shown simplified. See [docs/data-plugins.md](docs/data-plugins.md).

In the layer's properties, a mesh layer can be filtered to the features with certain names or values. In a `simplify` layer, clicking a feature offers to show it in full detail.

Drilled holes go under `holes`: a collar table and data tables (or data tables alone) as CSV or dBASE (`.dbf`) tables, joined by hole id. A `.dbf` is read as published, for example the attribute table of a borehole shapefile: list the `.dbf` alone (the geometry is not read), optionally with the `.cpg` and `.prj` of the same base name. The columns are found by name (hole id, lat/lon or x/y, elevation, depths or from/to). Tables with their own conventions are read through a **hole schema**, which names their columns, the depth unit, the CRS of x/y, and the columns to ignore. A hole set names one (`"schema": "isgs-geostorm"`, and optionally `"crs"`), or the viewer finds one from the column names. The CRS of x and y is the set's `crs`, else a listed `.prj`, else the schema's, else the scene's. Interval rows whose end is not below their start are dropped, with a warning giving the count. The built-in preset `isgs-geostorm` reads the ISGS GEOSTORM borehole tables: a header table (`API, UTM_X, UTM_Y, BORE_ID, TD, ELEV_FT`) and a lithology table (`api, fmtop, fmbase, …, INTERPRETED`), or the two combined. Depths are in feet and positions in NAD83 / UTM zone 16N, and `INTERPRETED` is shown first. Holes placed from x/y can be given another coordinate system after they are read in, one hole or many at a time: select them and set *Coordinates in* in their properties (for example `EPSG:26915` for holes in UTM zone 15). Blank goes back to the set's. Holes with x/y and no coordinate system (the scene's could not be read) are kept, unplaced, until they are given one. Plugins add schemas with `holeSchemas`. In a scanned folder (cases 2 and 3), CSV tables a schema recognises become a hole set without being listed.

The built-in preset `arcgis-core-intervals` reads core intervals of angled boreholes as ArcGIS exports them (dBASE cuts names to 10 characters): `HoleID, FromFt, ToFt, Azimuth, Inclinatio, TopElevati, Easting, Northing`, in feet. An inclination of 0 is straight down, and other angles are negative below horizontal. The endpoint columns (`X1` to `Z2`) are ignored in favour of the angles, and `Descriptio` is shown first. It names no CRS.

```json
"holes": [{ "id": "cores", "label": "Cores", "files": ["holes/cores.dbf", "holes/cores.cpg", "holes/cores.prj"] }]
```

**Datasets with no grid surfaces.** `"surfaces": []` is valid when `data` or `holes` lists something; `gridDir` is then optional. (Leaving `surfaces` out still scans `gridDir`.) The CRS is still needed, as `prjPath` or `crs`. The camera, default view, flat drape plane and elevation legend are then built on the extent of the `data` entries and of the holes from collar to total depth, fixed when the dataset loads. A `data` entry with `"frame": false` is left out of that extent, for data that should not affect the default view, such as faults far deeper than everything else. `"visible": true` or `false` on a `data` entry sets whether its layer starts shown, over its type's choice.

**Empty scenes.** A `layout.json` with only the coordinate system, `{ "crs": "EPSG:26916" }` or `{ "prjPath": "area.prj" }`, opens an empty scene. Add data to it with Open files or by dropping files on the viewer (see [Opening files](#opening-files)), or from Python or a modifier. The first data added frames the scene: its extent sets the camera, the default view, the flat drape plane and the elevation legend, as the data entries do for a dataset with no grids, and later data leaves that frame where it is. The state and county lines and remote layers do not frame it.

```json
{
  "crs": "EPSG:26916",
  "surfaces": [],
  "data": [
    { "id": "samples", "label": "Samples", "type": "point-table", "files": ["points/samples.csv"] }
  ]
}
```

The viewer lists surfaces in the order given. A surface can have an optional numeric `"z-order"` key. Surfaces with one come first in the viewer, sorted by it (ties keep list order), and surfaces without one follow in list order. Types and validation are in `src/data/layout.ts`.

Scan rules (cases 2 and 3):

- Files directly in `gridDir` are considered; subdirectories are not searched. Hidden files, `layout.json` and sidecars (`.prj`, `.tfw`, `.aux.xml`, `.ovr`, `.xml`, shapefile parts) are ignored as grids.
- A file that is not a grid the viewer reads, or does not parse, is skipped and reported as a warning with its error. If none parse, loading fails. A colour GeoTIFF (three or more bands) becomes an image to drape.
- A `.prj` named for a grid (`top.prj` or `top.asc.prj` beside `top.asc`), or the `<SRS>` in a GDAL `top.tif.aux.xml`, gives that grid's CRS.
- The id is the file name without its extension, lowercased, with runs of characters other than `a-z`, `0-9` and `_` replaced by `_`; duplicates get `_2`, `_3`, and so on. The label is the file name without its extension. Colors come from the palette in order.
- The order is shallowest first, by mean elevation of the grid (highest mean first, in feet).

### Grid formats and coordinate systems

Grids are kept as their files have them:
- **Values** are the file's, with its nodata as empty nodes. A signed-integer GeoTIFF with no nodata, or one its type cannot hold (ArcGIS writes 3.4e38 into int16 files), has the type's minimum (-32768) as empty.
- **Elevations** are shown in feet. A grid in metres is scaled once when it loads: a GeoTIFF's vertical unit key says which; otherwise ZMAP is taken as feet and the other formats as metres. A surface's `"unit": "ft"` or `"m"` in `layout.json` overrides this.
- **Coordinates** are not reprojected. A grid's CRS (from its GeoTIFF keys, including the WKT ArcGIS writes for user-defined projections, a `.prj` beside it, or `"crs"` on the surface) is compared with the scene's, and a grid in another CRS is refused with a message naming both. A grid that names no CRS is taken to be in the scene's. Grids that name one CRS need no `.prj`: the scene takes theirs (`"crs"` at the top of `layout.json`, an EPSG code, proj4 string or WKT, instead of `prjPath`). EPSG codes known without a definition: UTM zones on NAD83, WGS84, ETRS89, GDA94 and GDA2020, NAD83 / Conus Albers (5070, 6350), British National Grid (27700) and RD New (28992); others need a `.prj` or a proj4 string.
- Only north-up GeoTIFFs are read as height fields, whole (up to 4096 × 4096 pixels).

### How the viewer gets the data

There is no conversion step. A Vite plugin (`scripts/dataset-plugin.ts`) serves one dataset directory at `/data/`: `.synthetic/` by default, or the directory in the `DATASET` environment variable. The browser fetches `layout.json`, parses each ZMAP grid with `@data-exp-lab/formats` and computes z ranges itself. The plugin resolves the dataset (scanning when `surfaces` is not listed) and serves and builds the resolved layout, so `dist/data/layout.json` is the fully listed version. `npm run build` copies it, the projection file and the listed grids into `dist/data/`, so a build carries the restrictions of the dataset it was built from.

A restricted dataset is read only when you name its directory with `DATASET` (see [Restricted data and AI assistants](#restricted-data-and-ai-assistants)); its `layout.json` lives with the data, never in the repo. See [`data-sources.yaml`](data-sources.yaml).

## Run

```bash
npm run synth           # (re)generate .synthetic/; --nx, --ny, --spacing
npm run dev             # dev server, viewing .synthetic/
npm run build           # production build into dist/, with the dataset in dist/data/
npm run typecheck       # vue-tsc
npm run build:widget    # the Jupyter widget's bundle, into python/src/zmap_viewer/static/
npm test                # vitest, synthetic data only

DATASET=<dataset dir> npm run dev   # restricted data: run it yourself
```

### Publishing

The viewer can be served to chosen networks from your own machine, with Docker and the synthetic dataset: see [`docs/deployment.md`](docs/deployment.md). Hosts run tagged releases; [`docs/releasing.md`](docs/releasing.md) describes how to make one.

The Pages workflow is the only way the public site is published. It builds with `--base` set to the site's path, then runs `npm run check-synthetic-build -- dist`, which fails unless `dist/data/` holds exactly the default synthetic dataset (it regenerates that dataset and compares the files). Never publish a `dist/` built on your own machine: it may contain the dataset `DATASET` pointed at. In the repository settings, Pages must use "GitHub Actions" as its source.

### Loading a folder

Drag a dataset folder onto the viewer, or use "Browse…" / Open folder, to replace the scene with it. The folder follows the same layout rules as a served dataset (`layout.json` with or without `surfaces`, or no `layout.json`). Files are read in the browser only: nothing is uploaded. If the folder cannot be resolved, an error is shown and the current scene stays; files the viewer does not read are listed in the Layers panel. The scene's settings reset on each load, to the defaults in Settings → New datasets.

A folder without a `layout.json` can hold shapefiles, alone or beside grids; no layout is needed. A folder with a layout shows only what the layout says.

- Each point `.shp` (types 1, 11 and 21) becomes a `shapefile-points` layer, and each multipatch `.shp` a `shapefile-mesh` layer, with whichever of its `.dbf`, `.shx`, `.prj` and `.cpg` are beside it. To find the type, only the first 100 bytes of each `.shp` are read.
- A multipatch `.shp` over 200 MB is listed switched off, with its size in its name. Switching it on reads it feature by feature, simplified to 50 ft; nothing but its header is read before that, and it does not affect the starting view (unless the folder holds nothing else). It needs its `.shx`. For another tolerance, use a `layout.json` with `simplify`.
- The dev server, builds and the Jupyter widget skip these large files instead. In a served dataset, list one in a `layout.json` with `simplify`.
- Other shape types and unreadable headers are listed as skipped, with the reason.
- Layers are named for their files and ordered by name. Only the first point layer and the first mesh layer (of 200 MB or less) start shown, so that a folder of many files opens quickly.
- Point shapefiles without z (types 1 and 21) are listed but do not draw: give their elevation column with the `z` option in a `layout.json`.
- A `.prj` named for a shapefile is that file's CRS. With no other `.prj` and no grids, the scene takes the CRS of the first shapefile (by name) that has one. A shapefile in another CRS than the scene's is refused when it loads.
- Subfolders are not searched, and borehole tables in `.dbf` files are not recognised.

### Opening files

**Open files** (Ctrl+Alt+O), or dropping files rather than a folder on the viewer, adds them to the current scene instead of replacing it:
- **Hole tables:** CSV tables a hole schema recognises (GEOSTORM's collar and lithology tables, say) become one hole set per schema.
- **Other tables:** delimited text (CSV, TSV, TXT) becomes a table, for SQL, Python and modifiers (such as CSV → boreholes).
- **Grids:** ZMAP, ESRI ASCII, Surfer and single-band GeoTIFF grids become surfaces. A `.prj` opened with a grid of the same name gives its CRS, which must be the scene's.
- **Anything else** (another `.prj`, a view, a colour image) is reported and left alone.

Like layers put in from Python, they last for the session.

## The workbench

The toolbar across the top holds the commands. Under File are Open folder, Open files, Open view, Save view and Copy link, then Undo and Redo (Ctrl+Z, and Ctrl+Shift+Z or Ctrl+Y; ⌘ on a Mac). Undo takes back changes to the view, but not camera moves or the selection; in a text field, such as the SQL editor, Ctrl+Z undoes the typing instead. Under View are Reset camera, Zoom to selection and Measure; Look down and Face north are in the scene's tilt control and compass, and in the palette. Tools hold plugins' commands, such as Drill holes. Commands and Settings are at the right. In a narrow window, or a notebook cell, only the icons show.

**Commands** opens the command palette (Ctrl+Shift+P or Ctrl+K, ⌘ on a Mac, or F1). Type part of a command's name and press Enter to run it; the palette shows each command's keys and SpaceMouse buttons. Defaults include:
- **Files:** Ctrl+S saves the view, Ctrl+O opens one, Ctrl+, opens Settings.
- **Camera:** Home resets the camera, F zooms to the selection, T looks down, N faces north. The SpaceMouse's left button faces north and its right button resets the camera.
- **Panels:** Alt+1 to Alt+5 show or hide them.

Settings → Shortcuts and buttons changes any of these by pressing the new key or button.

The bar down the left side opens panels:

- **Layers** lists every layer, grouped by where it came from: the dataset's surfaces and images, layers added at run time (from Python, a file or an analysis), the reference state and county lines, and the remote layers.
  - The checkbox on a row shows or hides it. The checkbox on a group does so for the whole group.
  - Click a row to select it. Ctrl/Cmd-click adds or removes one; Shift-click selects a range.
  - **Right-click** a row for a menu: Show/Hide, Zoom to, Rename, Group or Ungroup, Query in SQL, Open in Python, Export CSV and Remove, as fit the item. On a selected layer, it acts on the whole selection. A hole set's menu acts on the set. Plugins add entries (`itemMenu`).
  - **Height from values:** a one-band image that is read whole (a DEM GeoTIFF, say) can be drawn at its own values as heights in place of draping: turn on *Height from values* in its properties and set the scale (feet per unit: 3.28084 for metres) and an offset in feet. It covers the data's extent, as the flat plane does.
  - **Groups:** select layers and press Ctrl+G (Cmd+G) to put them in a named group, listed first under Groups. A group's checkbox shows or hides its layers, clicking its name selects them all, double-clicking renames it, and × (or Ctrl+Shift+G with the group selected) ungroups it. Groups are part of the document, so saved views and links keep them.
  - Below the list are the selected layers' properties. For one layer, that is all its settings (for a remote layer, also its fetch controls). For several, it is the settings they share, marked "mixed" where they differ.
- **Scene** holds the vertical exaggeration, the coloring and the scale bar.
  - **Scale bar** (or press B): a striped post, like a drilled hole, with its elevations labelled in feet, and two striped arms along x and y at its top labelled with their length (metres or kilometres; feet or miles when the scene's coordinate system is in feet). It stands at the south-west corner of the data; *Move to view centre* stands it on whatever is at the centre of the view, and *Corner* puts it back. The post spans the data's elevations, so it shows depth at the vertical exaggeration in use; labels that would crowd, as from above, are left out. Whether it is shown and where are part of the view.
- **Measure** (toolbar, or press M): click points in the scene, on surfaces, meshes, points or anything else drawn, to measure along them. For two points, a card lists the distance between them along the ground and in a straight line, the change in elevation, the grid bearing from the first to the second, and the plunge (degrees below the horizontal). For more, it lists the path's length along the ground and in straight segments, then the same from its first point to its last. A dashed line joins the points over the scene, each segment labelled with its length. *Remove last point* (Backspace) and *Clear* edit the path; Done or Esc stops measuring, and the path stays in the view, summed up in a line with *Edit* and *Clear*. The path is part of the view: saved views and links keep it, and Undo takes points back. Lengths are in metres or kilometres, or feet or miles when the scene's coordinate system is in feet; with no known unit, ground distances are in scene units, and straight lines and plunge, which need one, are left out.
- Below a rule are the panels of the bottom dock: **Charts** (the strip logs of the selected holes first, then charts of your own), **Python** and **SQL**. The dock has a tab for each, and its top edge can be dragged to resize it. A side panel and a dock panel can be open together, and the side panel's edge can be dragged too.

**Settings** has these sections:
- **Scene information**: the dataset, its coordinate system and unit, its extent and centre, and its elevation range.
- **Appearance**: the theme, and whether to show the navigation controls and the minimap.
- **Navigation**: map or free rotation, and how fast flying and zooming are.
- **Shortcuts and buttons**: what each key and SpaceMouse button runs.
- **New datasets**: the vertical exaggeration and coloring a dataset starts with when it is opened without a saved view.
- **Plugins**: turns optional plugins (Drill holes, Python) on or off.

Settings, and which panels are open, are kept in this browser. They are not part of saved views or links.

A 15-minute walkthrough on the synthetic data, for demos and for new users, is in [`docs/demo.md`](docs/demo.md).

Panels, commands and settings sections are all contributed by plugins, the viewer's own included. See [`docs/plugins.md`](docs/plugins.md).

## Saved views

Moving around works like a map: the ground stays level and up stays up. Drag to move the ground, right-drag (or Ctrl-drag) to orbit the point under the cursor, middle-drag (or Shift-drag) to look around from where you are, and use the wheel to zoom toward the cursor. Double-click flies toward a point. W A S D fly, Q and E go down and up, and the arrows turn and tilt; holding Shift flies four times faster, with the keys or a SpaceMouse. On a touch screen, pinch, twist and move two fingers up or down. The compass (top right) shows the heading; click it to face north. The buttons beside the tilt angle look straight down or return to an oblique view. "Map" switches to free rotation (vtk.js's trackball) and back; the choice is remembered. A SpaceMouse can be connected with "3D mouse" in Chrome, Edge and the desktop app; see [`docs/navigation.md`](docs/navigation.md).

Below the compass, a map seen from straight above (it can be hidden) shows where each layer lies: surfaces by where they have data, holes as dots, other layers as outlines, dashed when hidden. The camera is the red arrow, pinned to the edge when it is off the map, and the shaded shape is the ground in view. Hovering names the layers under the cursor; clicking moves the view there.

Everything you set in the viewer (each layer's settings, vertical exaggeration, coloring, remote fetch settings, the camera, and which layers are selected) is one JSON document, described by [`schemas/viewer-document.schema.json`](schemas/viewer-document.schema.json). It holds no data. Saved views and links leave out the selection. Save view downloads it as `view.json`, Open view applies one, and Copy link copies a link with the view compressed into its `#view=` fragment. Opening a view moves the camera to it. Ids the current dataset does not have are listed and ignored. Views are limited to 1 MB, as files, links and shared-session messages. A link carries the view only: whoever opens it sees it applied to the dataset their viewer loads. The camera is stored relative to the center of the surfaces' extent, so a view only makes sense for the dataset it was made for.

### How the viewer is put together

The document lives in a store (`src/model/`) that is the only thing the UI changes. The vtk.js scene engine (`src/scene/engine.ts`) draws whatever the store holds and reports what it derives from the data (legends, load and fetch progress) separately. The sharing session (`src/sync/`) replicates the store over a `Transport`. Each part can be driven without the others, so a server or a notebook could hold or change the document through another transport later.

## Python panel (experimental)

The Python panel (the terminal icon on the left, in the bottom dock) opens a Python editor working on the scene's layers, in the page itself ([Pyodide](https://pyodide.org), loaded from its CDN the first time the panel opens). The `viewer` module lists the layers and tables and reads any of them:
- `data(id)` gives a surface's grid, points with their channels, a hole set's tables, or a line layer's table;
- `get`, `points` and `table(name)` do the same for one kind each.

It also puts in new items:
- `put` adds or replaces a surface;
- `put_table`, `put_points` and `put_holes` add a table, points or holes from a `Table`, a dict of arrays or a DataFrame. Holes are read as hole CSVs are, with an optional hole schema and coordinate system.
- `remove(id)` takes out anything put in. Packages Pyodide has, such as SciPy, load when a script imports them. "Download script" saves every run so far as a percent-format script (cells marked `# %%`); "Open script…" loads one back into the editor. Results are not saved in views or shared; a reload starts from the dataset again. See [`src/python/viewer.py`](src/python/viewer.py) for the API.

Python runs with the page's own access: it can read everything loaded and send it over the internet. Python that comes with an opened view, a view link or a scene file, or that the assistant writes, waits for you to read it and choose Run. For restricted data, see [`docs/security.md`](docs/security.md), which also gives a Content-Security-Policy that stops the page connecting anywhere else.

## SQL panel

The SQL panel (the database icon, in the bottom dock) runs SQL on the layers with [DuckDB](https://duckdb.org) in the page. Every loaded layer is a table, and Python's `tables()` and `table(name)` read the same rows:

- **point layers:** a point table's every column, or a point cloud's `x`, `y`, `z` and channels;
- **hole sets:** `<set>_header` (a row per hole: position, elevation, depth, metadata), `<set>_lithology` (a row per interval: `from`, `to`, the elevations of its ends `z_from` and `z_to`, `x` and `y` at its top, and the interval properties) and `<set>_samples` (a row per sampled depth, with its `z`, `x` and `y`); depths are measured along the hole, and these positions follow an angled hole's path;
- **surfaces:** a row per grid node (`i`, `j`, `x`, `y`, `z`), made when a query first names it;
- **lines:** a row per vertex (`line`, `seq`, `x`, `y`).

Positions are in the scene's CRS and depths and elevations in feet. DuckDB is served by the viewer itself, fetched the first time the panel opens (about 8 MB compressed). It cannot read URLs or files, or load extensions. Ctrl+Enter runs the query. While DuckDB (or, in the Python panel, Python) loads, the editor is greyed out and cannot be typed in.

The buttons above a result are result actions. Plugins contribute them (`sqlResultActions`), and an action that does not fit the result is greyed out, with the reason as its tooltip. The SQL plugin's are:
- **Add as points**: needs x, y (or lon, lat) and z columns;
- **Add as holes**: needs a hole id column; the columns are read as hole CSVs are;
- **Add as table**;
- **Make a modifier**: the query becomes a modifier reading the tables it names, made again when they change;
- **Download CSV**. See [`docs/data-plugins.md`](docs/data-plugins.md).

Clicking a point in the scene shows its row in a card.

Whole numbers in results are shown whole (they are often ids); others to 7 significant digits.

### Scripts

The SQL and Python panels each have a menu of named scripts, plus a scratch buffer. **Save as…** names the editor's text as a script. Scripts are part of the document, so saved views and links carry them. They are listed under **Scripts** in the layer tree: click one to open it in its panel, double-click to rename it, × to delete it. The commands "New SQL query" and "New Python script" start one. Edits to an open script are saved into the document as you type.

## Charts

The **Charts** panel (in the bottom dock, Alt+6) holds charts of the data. Charts are listed on the left; the one picked is drawn on the right, and **Settings** shows what makes it.

- **Strip logs** are listed first whenever the scene has drilled holes: the selected holes side by side, with the overview map to brush holes, and the sort, datum and fill controls above them. There is nothing to write or set up. **Show logs** in a hole's properties, the Drill holes button in the toolbar, or Alt+3 opens them.

- **+ New** makes a chart of a type the plugins give. With the Python plugin:
  - **Altair:** a script that sets `chart` to an Altair chart, drawn as Vega-Lite.
  - **Matplotlib:** a script that draws a figure (`chart`, or pyplot's current figure), drawn as SVG.

  A new chart's script starts on one of the tables loaded. Scripts read tables with `table(name)` (`.to_pandas()` for a DataFrame) and layers with `data(id)`, as in the Python panel.
- **Drawing:** a chart is drawn again when its settings change. Script edits apply on Ctrl+Enter or when the editor loses focus. **Run** draws it again with the data as it is now. Python, Altair, pandas and matplotlib load from the Pyodide CDN the first time.
- **Safety:** charts read no URLs or files (a Vega spec carries its data), and an SVG is shown as an image, so nothing in it runs.
- **Saving:** charts are part of the document, so saved views and links keep them. Double-click a chart's name to rename it.

Plugins add chart types (`chartTypes`).

**Load example** (in the toolbar, and at the foot of the chart list) shows these off on whatever is loaded:
- an Altair chart of a points layer with linked brushing (drag a box on the map and the histogram follows);
- a matplotlib section through all the surfaces in their own colours, and a contour map of the first;
- a modifier stack on the points layer: thin, keep the deeper half, and a switched-off lift of 500 ft to try.

The charts read the points after their stack, so changing the stack and pressing Run shows the difference. The charts need the Python plugin; the stack does not.

## Modifiers

### Modifier stacks

Points layers and tables each have a **stack** of modifiers, as objects do in Blender. Select one, and its stack is under its properties in the Layers panel. Tables are listed under **Tables** in the layer tree.

- **Steps:** each step is a card with its own settings. They apply top to bottom, and the last one's result is shown in the item's place. The item's own data is never changed: take the steps away, or turn them off, and it is back.
- **Cards:** the checkbox turns a step on or off, ▾ folds it, and ⋯ moves, duplicates or removes it.
  - A card shows how many rows came out of its step.
  - A card whose step fails is marked with the error, and the steps after it go on with what came before it.
- **Adding steps:** use **+ Add modifier**, or right-click an item and choose **Add modifier ▸**. Right-clicking one of several selected points layers adds the step to them all. **Copy modifiers to the selection** copies one layer's stack onto the others selected.
- **Step types:**
  - **Filter**, **Thin**, **Random sample**, **Sort and limit**, **Choose columns**, **Rename column** and **Scale and offset** run in the browser as they are.
  - **Add a column** (a DuckDB expression) and **SQL** (a query over the table `input`) come with the SQL plugin.
  - **Python** (a script given `table` that sets `result`) comes with the Python plugin.
  - Plugins can add step types (`stackSteps`).
- **Points:** a points layer's stack starts from its points as a table: `x`, `y`, `z` (scene coordinates, feet) and its channels. The result needs `x`, `y` and `z` to be drawn.
- **Saving:** stacks are part of the document, so saved views and links keep them.

### Modifiers that make items

A modifier is a DuckDB query over named input tables, made into an item: a **table**, **points** or **holes**. The Modifiers panel (in the side bar, with the SQL plugin) lists them and edits the selected one; it is to become "New item from…" in the layer tree. Its output is listed under Dataset like the dataset's own layers, can be queried and modified again, and is made again when the query, the inputs or the input data change.

- **Inputs:** the query reads each input by its name (`FROM collar`), and the modifier says which table each name is. The same query therefore works on other tables.
- **Python modifiers:** a modifier can run Python instead (the "Python script" template, or "Runs: Python").
  - Each input is a `Table` variable of its name, and the script sets `result` to a `Table`, a dict of arrays or a DataFrame.
  - It runs in a namespace of its own each time; what it prints is shown in its status.
  - Python loads from its CDN the first time one runs. Running a Python script that a modifier uses in the Python panel sets that modifier's inputs as variables first.
- **Reuse:** "Make it a script" moves a modifier's query into a script. Another modifier can use that script with other tables ("Duplicate" starts one). Opening the script in the SQL panel runs it with the inputs of the first modifier that uses it.
- **Tables from files:** CSV, TSV and text files opened with Open files (or dropped on the viewer or the Modifiers panel) come in as tables of their own, named from the file, for modifiers, SQL and Python. They last for the session: a saved view keeps the modifiers, and they run again once their tables are open.
- **Templates:**
  - **CSV → boreholes** joins a collar table and an interval table by hole id. It finds the id columns as the hole reader does, with a hole schema's names first (GEOSTORM's `API` and `api`), and makes holes.
  - **Filter rows** and **Query** are starting points for others.
  - **Generate data** (SQL or Python) reads no tables: the query or script makes all of the data (`generate_series`, NumPy), which the modifier can make points or holes.

  Plugins can add templates (`modifierTemplates`).
- **Output settings:**
  - Holes can name a hole schema for their column names.
  - Holes and points can name the coordinate system of their x and y (blank: the schema's, or scene coordinates).
- **Status:** each modifier shows what it made (or why it made nothing, such as a table that is not open) and the reader's warnings.

## Jupyter widget

[`python/`](python/README.md) is a Python package that runs the viewer in a notebook cell with [anywidget](https://anywidget.dev). It loads a dataset folder or surfaces made from NumPy arrays, mirrors the viewer document in Python (`v.set("scene.verticalExaggeration", 40)`, `v.document`, `v.on_change(...)`), and checks everything the browser sends against the document schema. `npm run build:widget` builds its bundle into `python/src/zmap_viewer/static/`, which is not committed. The widget sends data only from the kernel to the browser showing the cell; sharing is off in it.

## Assistant (experimental)

A chat assistant in a bottom panel (**Alt+7**) that reads the view and the data and changes the view: "hide the images and exaggerate 40×", "which samples have the most gold?". Its tools run in the page:
- read the layers, tables and document;
- change the document, through the same validation as everything else;
- run commands;
- run read-only SQL.

Each tool call shows as a card you can open.

It is off unless the viewer is built or served with `VITE_ASSISTANT=1`. Without it, its code (and the [Vercel AI SDK](https://ai-sdk.dev) it uses) is left out of the build. The GitHub Pages build refuses it.

The deploying organization chooses the model. The page talks only to the organization's gateway, an OpenAI-compatible endpoint (an LLM proxy, Azure OpenAI, vLLM, Ollama…) that signs the person in and holds the model's credentials. By default the page holds no key; it sends the gateway's cookies, also across origins.

```bash
VITE_ASSISTANT=1 VITE_ASSISTANT_URL=https://llm.example.org/v1 VITE_ASSISTANT_MODEL=some-model npm run build
```

Services that give each person an API key and accept requests from web pages can be used directly, such as NCSA's [Lumen](https://lumen.ncsa.illinois.edu/help/api). Build with `VITE_ASSISTANT_AUTH=key` and the service's URL, and the panel asks each person for their key. The key is kept in the page's memory only and sent only to that URL. Without `VITE_ASSISTANT_MODEL`, the person picks a model from the service's list.

```bash
VITE_ASSISTANT=1 VITE_ASSISTANT_AUTH=key VITE_ASSISTANT_URL=https://lumen.ncsa.illinois.edu/v1 npm run build
```

`VITE_ASSISTANT_URL` defaults to `/llm/v1` on the viewer's own site. What the assistant reads goes to that endpoint: the conversation, the document, the layer and table names with their columns, and the first rows of its queries. Point it only at a model approved for the data. [docs/assistant-gateway.md](docs/assistant-gateway.md) describes how to set up the gateway securely, and the risks of personal keys.

Everything the assistant changes while answering one question is one step of undo: **Undo its changes** under the answer, or Ctrl+Z, takes it all back.

## Shared viewpoints

Sharing is off unless the viewer is built or served with `VITE_SHARING=1` (`npm run dev:share` sets it). Without it, its code is left out of the build, there is no Share button, and `#join=` links open the normal viewer. The GitHub Pages build leaves it off.

Press **Share** (bottom right) to show a QR code and link. People who open it on a phone or another computer see a follower view: red, green and blue axes (east, north, up) at the domain center, a box for the domain's extent, and a panel listing the scene settings (vertical exaggeration, coloring and legend, each surface's color, visibility and opacity). They receive a read-only copy of the primary's document (without its camera), updated as the primary changes it; only the primary can change scene settings. They load no data. Each follower turns and zooms their own camera.

Once followers have joined, a row of dots appears next to the Share button: **You** and one per follower (dimmed until they have moved). Click a dot to swing the camera to that follower's view and keep following it as they move. Moving the view yourself, or pressing Reset camera, stops following and keeps the current view as yours. Click **You** to go back to the view you had before. A new follower starts from the primary's view.

Sync uses [Trystero](https://github.com/dmotz/trystero): peers find each other through public Nostr relays and then talk directly over WebRTC. The room id and an encryption secret are in the link's `#join=` fragment, which is not sent to the web server. Nothing is contacted until Share is pressed. Followers need a secure context (HTTPS), so a Pages build with sharing turned on would work as it is. Locally:

```bash
npm run dev:share   # VITE_SHARING=1 vite --host over HTTPS with a self-signed certificate; open the network URL on the primary
```

Peers that cannot reach each other directly (some guest or conference networks) will not connect: there is no TURN server. With the restricted dataset, `dev:share` also exposes `/data/` on the network. Sharing sends surface labels and the elevation range to whoever has the link, for any dataset in the viewer, including one dropped into the Pages site (see `data-sources.yaml`).

## Remote layers

Remote layers are point clouds fetched from public services for the area in view, listed under Remote in the panel; select one to see its fetch controls. They start hidden and need the dataset's `.prj`. The data is downloaded only when you press Fetch, which replaces the row's points. A fetch over the row's suggested budget needs a click on "Fetch anyway". While the DEM row is shown it estimates the size of a fetch for the current view as the camera moves; that estimate is arithmetic and makes no requests. The 3DEP row's estimate reads metadata from S3, so it is made only when you press "Check points in view" (or Fetch); after the view changes the row says the view has not been checked. Rows plan for the ground in view, cut to the area of the dataset's surfaces, at a resolution set by the size of a screen pixel on the ground: zoomed out, a fetch covers the whole dataset area coarsely. A view whose center does not see the ground, or that shows no part of the dataset area, plans nothing. Each row's status has two lines: "Showing:" describes the points loaded by the last fetch (count, memory, and what they are), and the second line says what Fetch would load (points, download size, memory) or why there is nothing to load. A 3DEP download size starts as an upper bound (≤, the uncompressed size) and becomes an estimate (~) once a fetch from that project has measured the compressed size; the measurement is kept in memory for the session.

- **ISGS statewide DEM**: ground elevations in feet from the [ISGS Illinois statewide lidar DEM](https://data.isgs.illinois.edu/arcgis/rest/services/Elevation/IL_Statewide_Lidar_DEM_WGS/ImageServer), one point per requested pixel. Illinois only. The requested pixel size is the size of a screen pixel on the ground times the resolution factor (larger is coarser). The budget is in pixels (default 1,000,000).
- **USGS 3DEP lidar**: lidar points from the [USGS 3D Elevation Program](https://www.usgs.gov/3d-elevation-program) Entwine Point Tile (EPT) data on [AWS Open Data](https://registry.opendata.aws/usgs-lidar/), with elevations converted to feet. Illinois only, from the committed project index `src/remote/ept/il-index.json` (`npm run 3dep-index` rebuilds it). Where survey projects overlap, each place in the view gets the newest project that covers it; an older project fills in only where no newer one does. Tiles are fetched whole, and a coarse tile can cover much more than the view, so points outside the view, or inside a newer chosen project, are dropped after download. The estimate counts the points downloaded, so fewer may be shown. Settings:
  - finest spacing (default 2 m): the smallest point spacing to ask for. Spacing is in ground meters. A view zoomed further out uses the size of a screen pixel on the ground times the resolution factor instead. The octree level this resolves to is shown next to the setting.
  - suggested budget (default 2,000,000 points).
  - ground only (default on): keeps only points classified as ground. The estimate still counts all points. Noise points are always dropped.

  When a view draws on several 3DEP projects, the status lines give their number and years; the Settings section lists each project and its spacing.

**Keep as layer** (after a fetch) keeps what was fetched as a layer of its own under Dataset, named `<source> 1`, `<source> 2`, … (renamable in its properties), with its own display settings. The next fetch on the remote row leaves it as it is. A saved view or link records the area and settings it was fetched for, not the data, and fetches it again when opened. **Remove** in its properties takes it out.

Each row has an opacity slider and a colormap menu. Each remote layer colors by its own elevation range (2nd to 98th percentile).

Shown remote layers that have data always share one color range covering all of theirs. With Coloring set to Elevation, "Share color scale with remote layers" (off by default) adds the shown surfaces (zmin to zmax) to that range. It is off because depths between surfaces span hundreds of meters to kilometers, so a shared range washes out the relief of a ground surface. Colormaps stay separate: the surfaces have one colormap menu, under Coloring, and each remote row its own. The checkbox next to "Surfaces" shows or hides every surface at once.

The boundary drape's "Flat, top of data" plane rises above the highest point of the shown remote layers, so lines stay visible over them.

To add a source, implement `RemoteSource` (from `@data-exp-lab/remote`) and add it to `src/remote/sources.ts`. The controller and the EPT reader are in that package; which services the viewer uses (the ISGS DEM and the Illinois 3DEP index) is set in `src/remote/`.

## Restricted data and AI assistants

The repo is set up so that development and tests never need real data:

- Tests generate synthetic data in a temp directory.
- Commands default to `.synthetic/`. Run `DATASET=<dataset dir> npm run dev` (or `build`) on restricted data yourself, outside AI sessions.
- Nothing derived from restricted data (file names, layout files, grid values, statistics) goes into the repo or into an AI session.

Serving restricted data to people is a separate question: what code in the page can reach, and how to limit where it can send it, is in [`docs/security.md`](docs/security.md).

## License

BSD 3-Clause. See [LICENSE](LICENSE).
