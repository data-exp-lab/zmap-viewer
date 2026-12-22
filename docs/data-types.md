# More data types, selection and analysis: groundwork

This note covers what is in place for adding geo-registered rasters (GeoTIFFs as height fields or as
images), GeoJSON, selection, and analysis, and how each is meant to be finished. Nothing here is visible yet.

## Layers

Every layer goes through one model, whatever its data's origin:

- **Kind** decides how it is drawn and what its document entry holds: `surface` (visible,
  opacity), `points` (visible, point size, opacity, colormap), `lines` (visible, color, width,
  drape target), `image`, `hole` or `mesh` (below). The document (version 2) has one `layers` map, by id; `remote` keeps only the
  remote sources' fetch settings (outline, and the source's own settings). Version 1 documents,
  views and links are upgraded when read (`upgradeDocument`): the state and county lines become
  the layers `census-state` and `census-county`.
- **Origin** (`src/data/layerData.ts`; kinds and data are in `@data-exp-lab/layers`) only says where the data came from: `dataset`, `remote`,
  `bundled` (the Census lines) or `put`. It is not in the document, so a saved view applies to
  whatever layers a viewer has.
- **Data** (`LayerData`) is per kind: a `RegularGrid`, a point cloud, or polylines in lon/lat or
  scene x/y. `SceneEngine.setLayerData` is the one way data reaches a layer; remote sources
  (which now declare their `kind` and return `LayerData`) and `SceneEngine.putLayer` both use it.
- **Run-time layers**: `putLayer(info, data)` adds a layer (or replaces the data of one added this
  way) with a document entry of its kind's defaults; `removeLayer(id)` takes it away. This is the
  entry point for Python (#49's `put_grid`), files (GeoJSON lines, GeoTIFF surfaces) and analysis
  results. Ids of the dataset, remote sources and bundled lines cannot be overwritten.
- The domain (the camera frame and the default view) stays the dataset's surfaces, so a layer
  added later cannot shift saved cameras.

To add a kind (an `image` layer, say): its settings in `document.ts` and the schema, a variant of
`LayerData`, a view class, and a case in `SceneEngine.setLayerData` and `applyLayer`.

## What is in place

| Piece | Where | Status |
|---|---|---|
| Format-neutral height field | `@data-exp-lab/formats` `grid.ts` (`RegularGrid`, `sampleGrid`, `cellZ`, `gridStats`) | Used by the scene, the drape code and loading; ZMAP is one source of it |
| Grid readers by format | `@data-exp-lab/formats` `readers.ts`; `format` on a surface in `layout.json` | Only `zmap` registered (and in the layout schema's enum) |
| Geo-registered raster | `@data-exp-lab/geo` `raster.ts` (`GeoRaster`, GDAL-style `GeoTransform`, `rasterToGrid`) | Types and maths only; nothing reads files into it |
| Selection | `@data-exp-lab/geo` `selection.ts` (`Selection`, `validateSelection`) | Not in the document, schema or UI |
| Selection applied to data | `src/analysis/select.ts` (`gridMask`, `pointsMask`, `maskedStats`) | Not called yet |
| Contours | `src/analysis/contours.ts` (`contourGrid`, `contourLevels`): vtk.js's marching squares, with cells that touch an empty node dropped and segments joined into lines | Not called yet |
| GeoJSON in and out | `@data-exp-lab/geo` `geojson.ts`: `readGeoJson`/`parseGeoJson` (untrusted input, geometry only), `linesFeature`, `drapedPolylines`, `contoursToGeoJson`, `selectionToGeoJson`, `selectionFromGeoJson` | Not called by the UI |
| Picking | `SceneEngine.pick(px, py)`: vtk.js's hardware selector finds the drawn surface triangle or point, then `lineTriangle` (`@data-exp-lab/layers`) places the hit exactly | Not called by the UI |

## GeoTIFF as a height field

Built (`packages/geo/src/heightFields.ts`). `readHeightField` reads any grid format, ZMAP, ESRI
ASCII, Surfer or GeoTIFF, into a `RegularGrid` in the file's own coordinates, with the CRS and the
vertical unit the file states. Nothing is resampled:

1. A GeoTIFF's first band becomes the grid with `rasterToGrid` (north-up only), its nodata as NaN.
   Its CRS comes from the GeoKeys (`geoKeysCrs`): an EPSG code, or the WKT ArcGIS writes into the
   citation for a user-defined projection. A projected model with neither has no CRS, rather than
   its geographic base's.
2. `sameCoordinates` checks the grid's CRS against the scene's by mapping the grid's corners and
   center from one to the other (so ESRI and OGC WKT of one CRS agree), or by a shared EPSG code.
   A grid in another CRS is refused, not reprojected.
3. Without a `.prj`, a scanned folder's scene takes the first grid's CRS, so a folder of grids in
   one CRS is drawn as it is.
4. Elevations in metres are scaled to feet when the grid loads (`inFeet`), the one conversion.

Next: grids in another CRS than the scene's. Rather than resampling them onto a scene grid, the
surface could keep its nodes and values and draw them at transformed positions (a curvilinear
mesh, positions computed once and cached), which would need the analysis code (picking, drapes,
selections, contours) to accept node positions as well as a regular geometry.

## GeoTIFF as an image

In place: an `image` layer kind, one whole image draped on a surface or the flat plane, as lines
are. Selected in the layer list, an image shows its opacity and its own drape target.

- Layout: an `images` list (id, label, file) in `layout.json`; the file is a path inside the
  dataset directory. Dataset images start hidden and load the first time they are shown. The
  synthetic dataset has one: an RGB GeoTIFF in WGS84 lon/lat (`scripts/lib/tiff.ts` writes it).
- Reading: `readGeoTiff` (`@data-exp-lab/geo`, `geotiff.ts`) reads the first image whole into a `GeoRaster`,
  and refuses one over 4096 × 4096 pixels before reading its pixels.
- CRS: `sceneToRasterCrs` (`@data-exp-lab/geo`, `raster.ts`) takes scene x/y into the image's CRS: WGS84 or
  NAD83 lon/lat, Web Mercator, or the scene's own CRS given as the same WKT. Others need their
  proj4 definitions and are refused for now.
- Texture: `rasterTexture` (`@data-exp-lab/layers`, `imageDrape.ts`) makes RGBA (1 band gray, 2 gray and alpha,
  3 RGB, 4 RGBA; bands outside 0–255 stretched; empty pixels transparent) with a one-pixel
  transparent border. vtk.js's `vtkTexture` holds it, clamped to its edge, so the image ends at
  its own edge, not at the mesh's.
- Mesh: `drapeImage` copies the target's mesh under the image, subdivided where the target is
  coarse, following the target's triangles and leaving out the cells the surface leaves out.
  Each node's texture coordinate comes from taking it into the image's CRS and then to its pixel,
  so the image is placed exactly at the nodes without being warped first. `ImageLayer`
  (`@data-exp-lab/layers/vtk`, `imageLayer.ts`) draws it with a polygon offset toward the camera, unlit, and in the
  translucent pass (the border and empty pixels are transparent). It is not pickable: picks go
  through to the surface.
- Run time: `putLayer(info, { kind: 'image', raster })` adds an image from Python or a file. One
  put in without a CRS is taken to be in the scene's own; a file without one is refused.
  `layerData(id)` reads a layer's data back (not images, whose pixels are not kept). The widget's
  port to this is planned in `docs/widget-protocol.md`.

Not yet: mipmaps (a large image seen from afar can shimmer) and images in other CRSs.

### Values and colormaps

A one-band image (or a value and an alpha) is data, not a picture: a gravity anomaly, a seismic
amplitude, a depth. It is drawn by value, as surfaces are: the draped mesh gets about a node per
pixel (at most `MAX_VALUE_NODES`, a million), each node holds the value under it (`sampleValues`,
bilinear between pixel centres), and vtk.js colours them through a `vtkLookupTable` built from the
layer's `colormap` over its `range` (null for the image's own range). Values are interpolated
before they are mapped, nodata is NaN and transparent, and a new colormap or range is only a new
table: nothing is resampled or uploaded again. Any sample type works (8, 16 and 32-bit integers,
floats).

The cost is memory: about 50 bytes a node on the CPU and as much on the GPU, against 4 bytes a
pixel for a texture. So a whole image larger than the budget is sampled more coarsely, and a tiled
one-band image plans mosaics of at most 1024² (a colour one, 2048²). A tiled image's own range
comes from GDAL's statistics if the file has them, otherwise from its coarsest overview.

Later, for pyramids: tiles of one size could share one triangle list (the largest part of a
node's cost), or a view could keep one mesh and only move its nodes and values.

### Image pyramids

Large imagery cannot be loaded whole: it is read as a pyramid of levels, each cut into tiles, and
only the tiles the view needs are fetched. The aims are bounded memory and texture sizes, not
only less network traffic.

- Source (`@data-exp-lab/geo`, `tiles.ts`): a `TileSource` gives the levels (size, tile size, placement), the
  CRS and bands, and `tile(level, x, y, signal)`. It is all the rest needs, so any pyramid format
  can feed it. `openGeoTiff` (`geotiff.ts`) reads a Cloud-Optimized GeoTIFF this way by
  HTTP range requests: opening reads the headers, each tile one range. A GeoTIFF in strips is read
  whole as before. Tiled colour images must have 8-bit samples; one-band ones may have any.
- Range requests: the dev server's dataset middleware and dropped folders (`droppedFetch`, via
  `blobResponse` in `src/data/range.ts`) answer `Range` with 206.
- Plan (`@data-exp-lab/geo`, `tilePlan.ts`): from the view footprint on a plane at the drape height, the
  coarsest level at least as sharp as the screen at the view's center, and the tiles of it in
  view, nearest the center first. A level that would need more than 64 tiles or a mosaic over
  2048 pixels a side (`MOSAIC_MAX_SIZE`, 16 MB) gives way to the next coarser one.
- Mosaic (`@data-exp-lab/layers`, `tileMosaic.ts`): the plan's tiles go into one texture on one draped mesh, so
  tiles meet without seams and translucency does not double where they overlap. A slot shows the
  finest coarser level loaded until its own tile arrives; the coarsest level is always loaded
  when it is a few tiles. A plan inside the current mosaic keeps it, so small moves allocate
  nothing.
- Loader (`@data-exp-lab/geo`, `tileLoader.ts`): six requests at a time in the plan's order, requests the
  view stops wanting aborted, and an LRU cache of 64 MB of tile data.
- Layer (`@data-exp-lab/layers/vtk`, `tiledImageLayer.ts`): wraps `ImageLayer` (`setTexture`), plans on every view
  change, and uploads arriving tiles together at most every 60 ms. The texture is resizable, so a
  mosaic of a new size reallocates the GPU copy.
- Synthetic data: `images/synthetic_map_tiled.tif` is a COG at 0.0001° (256-pixel tiles, deflate,
  overviews down to one tile); `images/synthetic_anomaly_tiled.tif` is a one-band int16 COG with
  nodata, and `images/synthetic_anomaly.tif` a float32 one read whole.

Pregenerated caches on disk: a COG written ahead of time is one, and loads now from a dataset or a
dropped folder. Other formats (PMTiles, MBTiles, a directory of `z/x/y` tiles) need only a reader
that returns a `TileSource`. Preparing data: many images, possibly in different CRSs, become one
pyramid ahead of time with open tools: a GDAL VRT (`gdalbuildvrt`) mosaics them without copying,
`gdalwarp` reprojects where inputs differ, and `gdal_translate -of COG` writes tiles and
overviews. Tiles can stay in their own CRS, since draping places them by taking mesh nodes into
it. This belongs in the desktop app or Python, not the browser.

Not yet: tiled height fields (DEMs), mipmaps, and other cache formats.

### Draping or flat

Image and line layers are draped on a surface or lie flat. Flat, they sit on a plane at
`elevation` feet (negative below datum, as the grids are), or at the top of the data when it is
null, so a map of a subsurface horizon can sit at its depth. Draped, `drapeTarget` names the
surface. Remote point layers (a DEM, say) are not drape targets yet.

## Drilled holes

A hole set is one or more CSV or dBASE tables (`holes` in `layout.json`, or `putLayer` with `{ kind: 'hole', hole, set }`). `readHoleTables` in `@data-exp-lab/formats` (`holes.ts`) reads them without a fixed layout:

- Columns are recognized by name (`detectColumns`): hole id, latitude and longitude, collar elevation, depth, from and to, thickness, total depth. Units in names (`depth_ft`, `Top (m)`) are ignored; the set's `unit` says feet or metres.
- A table with depths is **samples** (a sensor log); one with from and to, or thicknesses added up from the top, is **intervals** (layers). A table with neither is a collar table, joined to the others by hole id. Without a hole id column, a hole is its location. Intervals that do not end below their start are dropped and counted.
- Every other column is a property if it varies down a hole, and hole metadata if it has one value per hole. Numbers or categories are told apart by their values.
- Depths are measured along the hole from the collar. Holes are vertical unless `azimuth` and `inclination` columns give them a path (`holePath.ts`), of straight lines between stations.

A path's offsets are feet along the grid axes of the hole's own CRS: for a hole read from projected x and y they are added in that CRS and each station is projected into the scene; for one read from longitude and latitude they are along the scene's grid (`src/scene/holePlace.ts`).

Each hole is a layer (`<set id>:<hole id>`, kind `hole`), grouped by set in the layer list. Picking the group picks every hole, so the properties panel sets the property shown, colormap, range, width and collar source on all of them at once, or on one hole picked alone. Holes of a set share their color scales (`propertySummary`) and category colors (`src/model/categories.ts`, the same in the 3D view and the charts).

The collar is the tables' elevation or, per hole, the DEM's ground there (`demElevations`, the ImageServer's `getSamples`, one request per 200 holes).

**In the scene** (vtk.js, `HoleLayer`): a thin stem along the path from collar to total depth, with the shown property over it, by interval or blended between samples. Clicking a hole picks it (picked on screen, `pickSegments.ts`, since lines are too thin for the hardware selector); Ctrl-click adds it; double-click frames it. The panel has *Zoom to*, *Show only these* and *Show all holes*.

**In the log view** (Vega-Lite, loaded when the view first opens; `src/analysis/logs.ts` and `logCharts.ts`): the picked holes side by side, intervals as fill and a numeric property as a curve. Holes are sorted by name, collar elevation, total depth, position, any metadata column, or the depth of a category's top. The vertical axis is depth below the collar, elevation (collars from the tables or the DEM), or depth below a chosen top (flattened). The depth modes show measured depth; in elevation mode an angled interval is at its true elevations, drawn straight between those of its ends. An overview map of every hole in the set picks holes by brushing, and clicking a log flies the camera to its hole. Both charts change only the document's selection, so the scene, the layer list and the panel follow them; vtk.js and Vega never talk to each other directly.

One actor pair per hole is fine for hundreds of holes. For many thousands, a set would be drawn as one polydata per set with per-hole cell ranges, and the document entries stay as they are.

### Planned: surfaces through holes

Picking a top (a category's top in a property, as for flattening) in the selected holes gives scattered points (x, y, elevation). Two ways to make a surface from them:

- **Gridded**: interpolate onto a regular grid over the holes (inverse distance, or minimum curvature) and `putLayer` it as a `surface`. It is then like any other surface: colored, picked, sent to Python, compared with the dataset's surfaces.
- **Triangulated**: a TIN through the points. vtk.js has no 2D Delaunay filter, so this needs a small library (such as delaunator) and a mesh layer kind.

Gridded comes first, since it needs nothing new in the scene. A depth brush in the log view could also highlight that depth range on the holes in 3D.

## Triangle meshes

A `mesh` layer draws arbitrary 3D triangles: surfaces cut by faults, closed bodies, steep faults,
which a `surface` (a regular grid) cannot hold. Its data is `{ kind: 'mesh', features, table }`:
each `MeshFeature` is `{ row, mesh }`, an indexed `TriangleMesh` (as `readMultiPatch` in
`@data-exp-lab/formats` gives it: `origin`, float32 `positions` relative to it, `indices`) in scene
x/y with elevations in feet, and its row in `table` (a `ColumnTable`, or null). `layerDataSize`
counts triangles. Reading files into it is not done yet; `putLayer` takes one.

**In the scene** (`MeshLayer`, `packages/layers/src/vtk/meshLayer.ts`): one actor per feature,
placed at its mesh's origin so state-plane coordinates keep float32 precision, scaled for vertical
exaggeration as surfaces are. `setFeature` adds or replaces one feature and `removeFeature` takes
one out, so features can be drawn as they load; the engine adds and removes their actors as they
come and go. Published files do not wind their triangles consistently, so `orientTriangles`
(`meshes.ts`) turns triangles over until each connected piece has one winding, and
`vertexNormals` follows it; with two-sided lighting both sides are lit alike.

**Settings** (`MeshSettings`): visible (hidden by default), opacity, color, `colorMode` and,
for it, `property`, `colormap` and `range`. `color` draws every feature in the color; `elevation`
colors each vertex by its z over the layer's own range unless `range` is set; `property` colors
each feature by its value in a column of the table: categories with the category colors, numbers
with the colormap over `range` or the column's 2nd to 98th percentile (`meshColoring`). The panel
shows a legend for the colormap and the categories.

**Filter** (`MeshSettings.filter`): null, or at most 8 conditions that must all hold, each
`{ property, values }` for a category column or `{ property, range: [low, high] }` for a numeric
one (either end null). Features that do not match are hidden, not removed, including those that
load later; a condition on a column the table does not have (or of another type) matches
everything, and the panel says so (`meshFilter.ts`). An empty cell matches no value or bound.

**Picking**: `pick` returns `{ kind: 'mesh', layer, x, y, z, feature, row }`, the exact hit on the
selected triangle (`lineTriangle`), with `feature` the index in the layer's `features`. A click in
the scene takes a hole near the pointer first, then a point, then a mesh (`clickPick.ts`); a mesh
feature is highlighted and its attributes shown.

**Full detail**: for a layer read with `simplify`, the card of the picked feature offers it as
published (`OpenedData.fullDetail`, `scene/fullDetail.ts`). Which features are so is view state,
not in the document: at most 3 and 2 million triangles at once, the oldest going back first.
**SQL**: a mesh layer with a table offers it as `<id>`, one row per feature (`feature`, then the
table's columns at the feature's row).

Not yet: reading files into meshes, draping on them, contours, selections, sending them to Python.

## Selection

- The current selection is something a person sets, so it goes in the viewer document (as
  `selection: Selection | null`, in a schema bump) and is checked by `validateSelection`.
  Followers then see it too.
- Making one: a click on the scene calls `SceneEngine.pick` (surfaces and remote points alike) for a point. A box or polygon is drawn
  over the scene and its vertices picked, or projected onto the flat plane at the top of the data
  when they miss every surface.
- Showing it: an outline draped like the boundary lines (`drapeLines` takes the ring).

## GeoJSON

GeoJSON is WGS84 lon/lat, so the scene transform is its only CRS step.

- Import: `parseGeoJson` keeps only geometry (properties are dropped, a third coordinate is
  ignored) and rejects anything malformed, out of range, nested too deep, or over the vertex cap.
  `projectLines` then `drapeLines` put its lines on a surface or the flat plane, exactly as the
  state and county lines are, so they follow the surface as drawn. `selectionFromGeoJson` turns a
  polygon (outer ring) or a point into a `Selection`. To expose it: a file picker that calls
  `putLayer(info, { kind: 'lines', lines: shapes.lines, coordinates: 'lonlat' })`; the layer then
  gets its document entry and a row under Lines like the boundary lines. The file's contents are
  data and stay out of the document, so a saved view remembers the settings but not the shapes.
  Add the input to `data-sources.yaml` then.
- Export: draped lines (`drapedPolylines` → `linesFeature`), contours (`contourGrid` →
  `contoursToGeoJson`, one feature per level with `elevation_ft` and `elevation_m`) and selections
  (`selectionToGeoJson`; a box's edges are sampled, since they curve in lon/lat). A third
  coordinate is metres from the dataset's vertical datum, not the WGS84 ellipsoid RFC 7946
  assumes; each such feature says so in `z_unit` and `z_reference`.

## Analysis

Operations take layers and an optional selection and return data: numbers (`maskedStats` over
`gridMask` is the first), or a new grid. A new grid is a derived surface; its values come from data,
so they stay out of the document. A recipe (operation, inputs, parameters) can be stored in the
document so a view rebuilds it. Running operations in a worker keeps the scene responsive on large
grids.
