# More data types, selection and analysis: groundwork

This note covers what is in place for adding geo-registered rasters (GeoTIFFs as height fields or as
images), GeoJSON, selection, and analysis, and how each is meant to be finished. Nothing here is visible yet.

## Layers

Every layer goes through one model, whatever its data's origin:

- **Kind** decides how it is drawn and what its document entry holds: `surface` (visible,
  opacity), `points` (visible, point size, opacity, colormap) or `lines` (visible, color, width,
  drape target). The document (version 2) has one `layers` map, by id; `remote` keeps only the
  remote sources' fetch settings (outline, and the source's own settings). Version 1 documents,
  views and links are upgraded when read (`upgradeDocument`): the state and county lines become
  the layers `census-state` and `census-county`.
- **Origin** (`src/data/layerData.ts`) only says where the data came from: `dataset`, `remote`,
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
| Format-neutral height field | `src/data/grid.ts` (`RegularGrid`, `sampleGrid`, `cellZ`, `gridStats`) | Used by the scene, the drape code and loading; ZMAP is one source of it |
| Grid readers by format | `src/data/readers.ts`; `format` on a surface in `layout.json` | Only `zmap` registered (and in the layout schema's enum) |
| Geo-registered raster | `src/geo/raster.ts` (`GeoRaster`, GDAL-style `GeoTransform`, `rasterToGrid`) | Types and maths only; nothing reads files into it |
| Selection | `src/model/selection.ts` (`Selection`, `validateSelection`) | Not in the document, schema or UI |
| Selection applied to data | `src/analysis/select.ts` (`gridMask`, `pointsMask`, `maskedStats`) | Not called yet |
| Contours | `src/analysis/contours.ts` (`contourGrid`, `contourLevels`): vtk.js's marching squares, with cells that touch an empty node dropped and segments joined into lines | Not called yet |
| GeoJSON in and out | `src/geo/geojson.ts`: `readGeoJson`/`parseGeoJson` (untrusted input, geometry only), `linesFeature`, `drapedPolylines`, `contoursToGeoJson`, `selectionToGeoJson`, `selectionFromGeoJson` | Not called by the UI |
| Picking | `SceneEngine.pick(px, py)`: vtk.js's hardware selector finds the drawn surface triangle or point, then `lineTriangle` (`src/scene/pick.ts`) places the hit exactly | Not called by the UI |

## GeoTIFF as a height field

1. Read the file with `geotiff` (already a dependency: the DEM layer decodes with it) into a
   `GeoRaster`: the band, `nodata`, the geotransform from `ModelPixelScale`/`ModelTiepoint` or
   `ModelTransformation`, and the CRS from the GeoKeys (an EPSG code) or an accompanying `.prj`.
2. Register a `geotiff` reader in `GRID_READERS`, and add `"geotiff"` to `format` in
   `schemas/layout.schema.json`.
3. If the raster is north-up and in the scene's CRS, `rasterToGrid` gives the grid directly.
   Otherwise it is resampled onto a scene-CRS grid: transform the scene grid's nodes into the
   raster's CRS and sample there with `crsToPixel`. Either way the result is a `RegularGrid`, so
   everything downstream (the scene, draping, picking, masks) works unchanged.
4. Readers then need the scene transform in their context. Today the CRS loads after the surfaces;
   it would load first (it needs only `layout.json` and the `.prj`).
5. Units: ZMAP surfaces are taken as feet. A GeoTIFF's vertical unit is often metres, so the layout
   entry or the reader needs a vertical unit and converts.

The DEM layer's `DemGrid` (`src/remote/dem/fetch.ts`) is the same idea as a `GeoRaster` in Web
Mercator; it could move onto `GeoRaster` when the reader exists.

## GeoTIFF as an image

In place: an `image` layer kind, one whole image draped on a surface or the flat plane, as lines
are. Selected in the layer list, an image shows its opacity and its own drape target.

- Layout: an `images` list (id, label, file) in `layout.json`; the file is a path inside the
  dataset directory. Dataset images start hidden and load the first time they are shown. The
  synthetic dataset has one: an RGB GeoTIFF in WGS84 lon/lat (`scripts/lib/tiff.ts` writes it).
- Reading: `readGeoTiff` (`src/geo/geotiff.ts`) reads the first image whole into a `GeoRaster`,
  and refuses one over 4096 × 4096 pixels before reading its pixels.
- CRS: `sceneToRasterCrs` (`src/geo/raster.ts`) takes scene x/y into the image's CRS: WGS84 or
  NAD83 lon/lat, Web Mercator, or the scene's own CRS given as the same WKT. Others need their
  proj4 definitions and are refused for now.
- Texture: `rasterTexture` (`src/scene/imageDrape.ts`) makes RGBA (1 band gray, 2 gray and alpha,
  3 RGB, 4 RGBA; bands outside 0–255 stretched; empty pixels transparent) with a one-pixel
  transparent border. vtk.js's `vtkTexture` holds it, clamped to its edge, so the image ends at
  its own edge, not at the mesh's.
- Mesh: `drapeImage` copies the target's mesh under the image, subdivided where the target is
  coarse, following the target's triangles and leaving out the cells the surface leaves out.
  Each node's texture coordinate comes from taking it into the image's CRS and then to its pixel,
  so the image is placed exactly at the nodes without being warped first. `ImageLayer`
  (`src/scene/imageLayer.ts`) draws it with a polygon offset toward the camera, unlit, and in the
  translucent pass (the border and empty pixels are transparent). It is not pickable: picks go
  through to the surface.
- Run time: `putLayer(info, { kind: 'image', raster })` adds an image from Python or a file.

Not yet: mipmaps (a large image seen from afar can shimmer), colormaps for one-band images, and
images in other CRSs.

### Image pyramids

Large imagery (and large height fields) cannot be loaded whole. The plan for them is a tiled
source: a pyramid of levels, each cut into tiles, loaded for the current view only.

- Format: Cloud-Optimized GeoTIFFs (internal tiles and overviews, read by HTTP range request
  with `geotiff`, already a dependency), or a tile service (XYZ/WMTS). An enormous dataset is
  converted once (e.g. `gdal_translate -of COG`) and served as static files.
- `LayerData` gains a variant holding a tile source (levels, tile size, CRS, `tile(level, x, y,
  signal)`), not arrays.
- Loading follows the view, as the remote point sources do: `viewFootprint` gives the ground in
  view; the level comes from the pixels per ground unit there; tiles outside the view or past a
  budget are not fetched; an LRU cache keeps recent ones. `RemoteLayerController` already plans,
  budgets, debounces and cancels by view, so a tiled source can reuse it.
- Drawing: one draped mesh piece per tile, with its texture; coarser tiles show until finer ones
  arrive.
- Steps: tile one image at one level (one `ImageLayer`-like actor per tile, each a piece of the
  draped mesh); then levels chosen by view; then a synthetic COG with overviews served with range
  requests (the dev server's dataset middleware would need to answer `Range`).
- Preparing data: many images, possibly in different CRSs, become one pyramid ahead of time with
  open tools: a GDAL VRT (`gdalbuildvrt`) mosaics them without copying, `gdalwarp` reprojects
  where inputs differ, and `gdal_translate -of COG` writes tiles and overviews (PMTiles or MBTiles
  are single-file alternatives). Tiles can stay in their own CRS, since draping places them by
  taking mesh nodes into it. This belongs in the desktop app or Python, not the browser.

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
