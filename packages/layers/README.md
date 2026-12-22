# @data-exp-lab/layers

What to draw for each kind of geological layer. The package root is renderer-neutral; `@data-exp-lab/layers/vtk` draws it with vtk.js.

**Renderer-neutral** (`@data-exp-lab/layers`):
- **Draping:** `drapeLines` follows lines over a height field (or the flat plane from `flatDrapeTarget`). `drapeImage` builds a mesh for a geo-registered image on a surface. `rasterTexture` and `sampleValues` give the image's colors or values.
- **Tiles:** `TileMosaic` combines planned tiles (from `@data-exp-lab/geo`) into one texture.
- **Color:**
  - `COLORMAPS` (preset names);
  - `colorRanges` and `unionRange` for shared or separate scales;
  - `categoryColors` and `MISSING_COLOR`;
  - `hexToRgb`.
- **Points and holes:** `pointBounds`, `percentiles` and `vertexCells` for point clouds; `holeGeometry` for a drilled hole's samples or intervals, colored by number or category, with points added where the hole bends.
- **Picking:** `lineTriangle` places a hit exactly on a picked triangle; `nearestSegment` finds the line under a pixel.

**vtk.js** (`@data-exp-lab/layers/vtk`):
- the layer views `SurfaceLayer`, `PointCloudLayer`, `LineLayer`, `HoleLayer`, `ImageLayer` and `TiledImageLayer`, each holding its actors and following vertical exaggeration;
- elevation and image lookup tables (`buildElevationLut`, `buildImageLut`) and `cssGradient` for legends.

vtk.js is an optional peer dependency, needed only for `/vtk`.

```ts
import { drapeLines } from '@data-exp-lab/layers';
import { LineLayer } from '@data-exp-lab/layers/vtk';
```
