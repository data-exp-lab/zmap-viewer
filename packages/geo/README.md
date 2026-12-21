# @data-exp-lab/geo

Geospatial pieces for a viewer of projected data, independent of any renderer.

- **CRS** (`createSceneTransform`, `fetchSceneTransform`): a projected CRS from the WKT of a `.prj`, with transforms to and from lon/lat and Web Mercator, one point or arrays in place. NAD27 is shifted with the NOAA CONUS grid (downloaded by `fetchSceneTransform`); every transform says which datum handling it got (`datumStatus`, `datumWarning`) rather than guessing quietly.
- **Rasters** (`GeoRaster`, `GeoTransform`): GDAL-style placement, pixel and CRS maths, `rasterToGrid` for a north-up raster as a `RegularGrid` (from `@data-exp-lab/formats`).
- **Projected tables:** `lonLatProjector` turns eastings and northings into longitude and latitude, and `gridUnitMeters` gives the unit of such a grid.
- **GeoTIFF** (`readGeoTiff`, `openGeoTiff`): whole images, or Cloud-Optimized GeoTIFFs read tile by tile over HTTP ranges through any `Fetch`.
- **Tiles**: `computeFootprint` (what a camera sees on a plane), `planTiles` (which level and tiles cover it) and `TileLoader` (a bounded cache that loads the plan in order and cancels what is no longer needed).
- **Selections** (`Selection`, `validateSelection`): points, boxes and polygons, checked when untrusted.
- **GeoJSON**: reading untrusted GeoJSON into lines, polygons and points, and writing lines, contours and selections as lon/lat with z in metres.

```ts
import { fetchSceneTransform, openGeoTiff } from '@data-exp-lab/geo';

const transform = await fetchSceneTransform(prjText);
const [lon, lat] = transform.sceneToLonLat(x, y);
const opened = await openGeoTiff(url, fetch);
```
