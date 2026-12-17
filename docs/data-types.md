# More data types, selection and analysis: groundwork

This note covers what is in place for adding geo-registered rasters (GeoTIFFs as height fields or as
images), GeoJSON, selection, and analysis, and how each is meant to be finished. Nothing here is visible yet.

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

An image (RGB, or a single band through a colormap) is shown draped on a surface, as boundary lines
are now.

- Data: a `GeoRaster` with 3 or 4 bands, kept as a texture; no resampling.
- Drawing: a draped copy of the target surface's mesh carrying texture coordinates into the image,
  with a small polygon offset so it sits on the surface. Each node's texture coordinate comes from
  transforming the node into the image's CRS and applying `crsToPixel`, so an image in any CRS the
  transform knows is placed correctly without being warped first. Nodes outside the image are
  transparent.
- Layout: a separate `images` list (id, label, file, format), since images are not surfaces.
- Document: an `images` map like `surfaces` (visible, opacity, drape target), and a schema version
  bump to 2 with `documentFor` filling defaults, as it does for surfaces now.

## Selection

- The current selection is something a person sets, so it goes in the viewer document (as
  `selection: Selection | null`, in the same schema bump) and is checked by `validateSelection`.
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
  polygon (outer ring) or a point into a `Selection`. To expose it: a file picker, and a document
  entry for each imported set's settings (visible, colour, width, drape target). The file's
  contents are data and stay out of the document, so a saved view remembers the settings but not
  the shapes. Add the input to `data-sources.yaml` then.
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
