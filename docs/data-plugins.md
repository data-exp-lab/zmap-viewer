# Data types as plugins

The viewer started with a fixed set of things to show: ZMAP surfaces, GeoTIFF images, drilled holes and lidar. New data keeps arriving that fits none of them exactly: tables of samples with many measured columns, octree-sorted point clouds, gridded models. This note describes how such data is added as a **data type** that a plugin contributes. A data type is responsible for reading its data, drawing it with a layer kind the engine already knows, and offering its rows for analysis. It also describes the columnar path that later work (DuckDB, linked charts, a deck.gl plan view) builds on.

Phases 1 and 2 are in place. Phase 1 added Arrow-ready tables, the data type interface and a built-in data type for point tables. Phase 2 added a SQL panel on DuckDB-WASM. The later phases are listed at the end.

## The pieces

```
layout.json  data: [{ id, label, type: "point-table", files, options }]
                                   │
                   ViewerPlugin.dataTypes  ──►  DataType.open(files, options, { read, transform })
                                                         │
                                       OpenedData { data: LayerData,  table: ColumnTable,  rowOf,  mask(selection) }
                                                         │                     │
                                     engine draws it as its kind     analysis: records, masks,
                                     (points: PointCloudLayer,       toArrow(table) ──► DuckDB-WASM,
                                     coloured by any channel)        Mosaic, deck.gl, Python
```

- **`@data-exp-lab/tables`** (package) holds a table as typed columns: numbers in a `Float64Array` (`NaN` where empty) or categories as `Int32Array` codes into a list of names (`-1` where empty). It reads delimited text (CSV, TSV, semicolon, pipe; the delimiter is found from the header), finds what columns mean from their names (`x`/`easting`, `y`/`northing`, `z`/`elevation`, `depth`, `lon`, `lat`, `id`; case, punctuation and a trailing unit are ignored), and turns a table into an **Apache Arrow** table with `toArrow`. The number arrays and category codes are used as they are, without copying, and empty values become Arrow nulls. `apache-arrow` is loaded the first time `toArrow` is called, so the viewer does not pay for it until something asks for Arrow.
- **`DataType`** (`src/data/dataTypes.ts`): `id`, `title`, the layer `kind` its data is drawn as, default settings for its layers (fixed, or a function of the entry's options and its place among the entries of the type), and `open(files, options, ctx)`. `ctx.read(path)` reads a file of the dataset, by its path inside the dataset directory. `ctx.transform` is the scene's coordinate system, and `ctx.sceneCrs()` its definition, for comparing with a file's. `open` returns `OpenedData`:
  - `data`: what the layer draws;
  - `table`: every row it read;
  - `rowOf`: the table row behind each drawn item;
  - `mask(selection)`: which drawn items a selection covers;
  - `warnings`: what it left out, and why.
- **`prepare`** is optional: `prepare(files, options, ctx)` is told of each entry before any is read. With `ctx.scope`, which is the same object for every entry of a dataset, a type can read a file once for the entries that list it, and drop it after the last has opened.
- **`extent`** is optional: `extent(files, options, ctx)` gives scene bounds `[xmin, xmax, ymin, ymax, zmin, zmax]` (scene x/y, elevations in feet), or null. It frames a dataset with no grid surfaces, so implement it where the answer is cheap, such as from a file header. `open` is later given the same `ctx`, so what `extent` read can be kept for it; `point-table` reads its file once this way. A type without `extent` does not affect the view.
- **Plugins** contribute data types with `ViewerPlugin.dataTypes`. Data type ids must be unique across plugins, and the registry refuses a clash. The engine is given the data types of the enabled plugins. A layout entry whose type no enabled plugin provides shows as a layer with an error ("no data type …: is its plugin enabled?").
- **The layout** lists data under `data` (`schemas/layout.schema.json`). Each entry has an id (unique among all layers), a label, a type, files inside the dataset directory, and options. The layout check makes sure the files stay inside the dataset directory, and the data type checks its own options, because both come from a file the viewer did not write.
- **The engine** registers each entry as a layer that loads the first time it is shown, as dataset images do. Once loaded, it keeps the `OpenedData`, so `dataTable(id)`, `dataRecord(id, index)` (for a point from `pick`) and `dataMask(id, selection)` serve analysis. The layer's status reports its channels (`LayerStatus.points`), with a summary of each and the scale the points are coloured by.
- **The document** gains two settings for point layers. `colorBy` names a channel, or is null for elevation. `range` is the span of a numeric channel's colormap, or null for the channel's 2nd–98th percentile. Categories get the category palette, and the properties panel lists them. Documents saved before these settings existed are upgraded on load (in the browser, and in the Jupyter widget's `view=`), and colour by elevation as before.

### The built-in point table

`point-table` (plugin `point-tables`, `src/data/pointTable.ts`) reads one delimited file with one point per row:
- **Position:** scene x/y in the scene CRS's unit, or longitude and latitude, which go through the scene's coordinate system. Elevation is in feet unless `unit` is `"m"`. The columns are found from their names, or named with the `x`, `y`, `z`, `lon` and `lat` options.
- **Channels:** every other column except the id is a channel the points can be coloured by.
- **Rows without a full position** are left out, with a warning. `rowOf` keeps the link back to the table.

```json
"data": [
  { "id": "assays", "label": "Assays", "type": "point-table", "files": ["points/assays.csv"], "options": { "unit": "m" } }
]
```

The synthetic dataset has one: `points/samples.csv`, about 2,500 samples between the first and last surfaces. Its channels are two assays that rise toward an invented anomaly, a density, and the lithology of the formation each sample lies in.

### Point shapefiles

`shapefile-points` (plugin `shapefiles`, `src/data/shapefilePoints.ts`) reads an ESRI point shapefile as published, with no conversion:
- **Files:** `files` lists the `.shp` and the files that go with it, in any order: `.dbf`, `.prj`, `.cpg` and `.shx`. Only the `.shp` is required, and all must share one base name. The `.cpg` names the text encoding of the `.dbf`; the `.shx` is not needed to read points.
- **Position:** the geometry's x and y, in the scene CRS, and its z.
- **CRS:** a listed `.prj` must give the same coordinates as the scene's CRS; a shapefile in another CRS is refused with a message naming both. It is not reprojected. With no `.prj`, the scene's CRS is assumed.
- **Channels:** every dBASE column. `N` and `F` fields are numbers; text, dates (`YYYY-MM-DD`) and logical fields are categories.
- **Table:** one row per record that is not deleted, with the geometry as `x`, `y` and `z` (as in the file; no `z` for shapes that have none) before the dBASE columns. A dBASE column of one of those names keeps it, and the geometry's column is `shape_x`, `shape_y` or `shape_z`.
- **Extent:** taken from the `.shp` header. With the `z` or `require` option, which change what is drawn, the whole shapefile is read for it instead.

Options:

| Option | Meaning |
|---|---|
| `unit` | Unit of z: `"ft"` (default) or `"m"`. |
| `z` | A numeric column to use for elevation in place of the geometry's z. Required for shapes without z. |
| `missing` | By column name, the numbers that mean "no value", for example `{ "DEPTH": [-1000] }`. Those cells become empty. |
| `require` | Column names. A row that is empty in any of them stays in the table but is not drawn. Use it where placeholder depths are baked into z. |

Rows with a null shape, an empty required column or no elevation are not drawn, with a warning giving the number of each.

```json
"data": [
  {
    "id": "picks", "label": "Picks", "type": "shapefile-points",
    "files": ["points/picks.shp", "points/picks.dbf", "points/picks.prj"],
    "options": { "missing": { "DEPTH": [-1000] }, "require": ["DEPTH"] }
  }
]
```

### Multipatch shapefiles

`shapefile-mesh` (plugin `shapefiles`, `src/data/shapefileMesh.ts`) reads an ESRI multipatch shapefile (surfaces, closed bodies, faults) as published, as a mesh layer:
- **Files, CRS and attributes:** as for point shapefiles.
- **Geometry:** triangle strips, fans and lists. Ring parts are skipped, and features with no triangles are not drawn; both give a warning.
- **Table:** the dBASE attributes of the layer's features, one row per record that is not deleted. A picked feature's record is its row.
- **Selection:** a selection covers a feature when it contains the centre of its bounding box.
- **Extent:** taken from the `.shp` header, of the whole file even with `where`.
- **Size:** a `.shp` over 200 MB is refused, without downloading it, unless the entry has `simplify` (below). In a folder without a `layout.json`, the browser and desktop app give such a file `"simplify": 50` and start it hidden.
- **One read:** layers that list the same files share one read of them. The file stays in memory until each of them has been shown once.

Options:

| Option | Meaning |
|---|---|
| `unit` | Unit of z: `"ft"` (default) or `"m"`. |
| `where` | By column name, a value or list of values. Only features that match every column are in the layer. Text must match exactly, and number columns take numbers. An unknown column, or no match, is an error. |
| `color` | `#rrggbb`: the layer's starting color. Without it, layers take the surface palette's colors in turn. |
| `colorBy` | A column to color the features by at the start. |
| `simplify` | The largest error allowed, in feet; 50 is a sensible value. The file is read feature by feature and each is simplified. |

One layer per file is an entry with no `where`. To split a file into layers, list it once for each:

```json
"data": [
  {
    "id": "upper", "label": "Upper formation", "type": "shapefile-mesh",
    "files": ["surfaces/formations.shp", "surfaces/formations.dbf", "surfaces/formations.prj"],
    "options": { "where": { "NAME": "Upper" }, "color": "#c2a878" }
  },
  {
    "id": "lower", "label": "Lower formations", "type": "shapefile-mesh",
    "files": ["surfaces/formations.shp", "surfaces/formations.dbf", "surfaces/formations.prj"],
    "options": { "where": { "NAME": ["Middle", "Lower"] }, "colorBy": "NAME" }
  },
  {
    "id": "basement", "label": "Basement", "type": "shapefile-mesh",
    "files": ["surfaces/formations.shp", "surfaces/formations.dbf", "surfaces/formations.prj"],
    "options": { "where": { "NAME": "Basement" } }
  }
]
```

#### Large files

A multipatch file of about 1 GB (hundreds of fault surfaces) is too large to read whole. With `simplify`, the `.shx` must be listed too, and there is no size limit:

```json
{
  "id": "faults", "label": "Faults", "type": "shapefile-mesh",
  "files": ["faults/faults.shp", "faults/faults.shx", "faults/faults.dbf", "faults/faults.prj"],
  "options": { "simplify": 50 }
}
```

- **First:** the `.shx`, `.dbf`, `.prj` and `.shp` header, so the layer has its table and extent before any geometry.
- **Geometry:** fetched by HTTP `Range` requests, small features first, and simplified in at most 4 workers, with about 150 MB being fetched and parsed at once. The dev server, opened folders and the desktop app answer ranges. A server that ignores them (200 instead of 206) is an error: the whole file is never downloaded.
- **Error:** simplifying moves a surface by about `simplify` feet at most, the simplifier's estimate, and keeps its borders.
- **Progress and failures:** the layer row shows how many features are in ("120 of 291"). A feature that fails is listed in the layer's properties and the rest carry on; nothing is retried.
- **Hiding** the layer stops the reading. Showing it again reads only what is missing.
- **Full detail:** clicking a feature offers "Full detail", which reads its record again by range and draws it as published until "Simplified" puts it back. At most 3 features and 2 million triangles are in full detail at once.
- **Memory:** only the simplified meshes are kept. Nothing is cached on disk, so every load reads the file again.
- **Not in the Jupyter widget:** it has no workers, so a `simplify` layer there lists each feature as failed.

A data type gives this by returning `stream(sink, signal)` in its `OpenedData`; the engine calls it once the layer is attached.

## Why Arrow, and where DuckDB and deck.gl come in

deck.gl does not read DuckDB, and DuckDB does not draw. They meet through **Apache Arrow**:
- DuckDB-WASM returns query results as Arrow tables and can take Arrow tables in (`insertArrowTable`).
- deck.gl draws Arrow tables through `@geoarrow/deck.gl-layers`, without converting rows to objects.
- Python reads the same buffers with pyarrow and polars.

So every data type gives its rows as a `ColumnTable` whose columns are already in Arrow's memory layout. Any data type then feeds all three without a conversion of its own.

The path stays open in both directions:
- **Out:** `toArrow(engine.dataTable(id))` gives an Arrow table today, ready for any of the three.
- **In:** a query result (Arrow) becomes a `ColumnTable` by reading its columns back. A data type could be backed by a query rather than a file.

## SQL (phase 2)

The `sql` plugin (`src/plugins/sql.ts`, `src/components/SqlPanel.vue`, `src/sql/`) adds a SQL panel to the bottom dock.

- **Tables:** each loaded `data` layer's whole table, and each other point layer's points (`x`, `y`, `z` and its channels), named after the layer id (`synthetic_samples`). They go into DuckDB as Arrow and go in again only when a layer's data changes. The editor completes table and column names.
- **Results:** a grid of the first 200 rows, with numbers, dates and times as numbers (`fromArrow`). A result with x, y (or lon, lat) and z columns can be added to the scene as a point layer, and its other columns become channels.
- **Hosting:** DuckDB-WASM (the build that uses WebAssembly exceptions, about 8 MB compressed) is a build asset of the viewer, fetched from the viewer's own site the first time the panel opens. No CDN is involved.
- **Locked down:** before any table goes in, external access is turned off, along with installing and loading extensions. A query cannot read a URL or a file, and no extension is fetched. DuckDB refuses to turn external access back on while it runs. `src/sql/database.test.ts` checks this against DuckDB's Node build.
- **Not in the document yet:** queries live only in the panel. Once a query can be saved in a view, opening a view must not run it without asking.

Clicking a point in the scene, within a few pixels, shows its row: the table row for a `data` layer, otherwise x, y, z and its channels.

## Next phases

Each is a separate change, in this order:

1. **Linked charts with Mosaic (vgplot)** over the same DuckDB: histograms and scatter plots of channels, with brushing that sets a selection mask on the layer. The chart specs (JSON) live in the viewer document next to the layers, so a saved view or a link restores them. Mosaic is chosen over Vega-Lite here because its queries run in DuckDB and scale to millions of rows.
2. **COPC** (Cloud-Optimized Point Cloud) through `copc.js`, as a second octree source in `@data-exp-lab/remote` next to EPT. It uses the same planning, budget and LAZ decoder, and its extra dimensions (intensity, classification, return number) arrive as channels.
3. **A deck.gl plan view:** a 2D map of the same layers, with GeoArrow layers for points and the existing GeoJSON for lines. Basemaps are off by default for the same reason as DuckDB's extensions: tile requests reveal the area being viewed. Turning one on is an explicit setting that names the provider.
4. **Built-in kinds as data types:** surfaces (ZMAP), images (GeoTIFF) and hole sets move behind the same interface. The layout keeps its `surfaces`, `images` and `holes` keys, read through their data types.

## Open questions

- **Surfaces and holes as tables.** Grids (nodes as x, y, z) and hole intervals would make useful SQL tables too; they are left out until there is a need.
- **Large tables.** A table is held in memory as columns, with limits of 5 million rows and 1,000 columns per file. Above a few million rows, data should come from an octree (COPC or EPT) or a DuckDB query with a spatial filter, not a whole file.
- **Category colours across layers.** Holes and samples colour a category by its place among that layer's own categories, so "Shale" can differ between them. A shared colour per category name (kept in the document) would make them agree.
- **Plugins that can be turned off.** `point-tables` is built in. A data type from a plugin that can be turned off leaves its layers in error while it is off; the document keeps their settings.
