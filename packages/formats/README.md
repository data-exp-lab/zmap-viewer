# @data-exp-lab/formats

Geological data formats, independent of any renderer.

- **`RegularGrid`**: a height field on a regular grid (row-major from the south-west, `NaN` where empty), with `gridStats`, `gridExtent`, `sampleGrid` (the surface at a point, on the same triangles a renderer draws) and `cellZ`.
- **ZMAP** (`parseZmap`): the ZMAP+ grid format.
- **Readers by format name** (`gridReader('zmap')`): bytes to a `RegularGrid`; new formats register here.
- **Checked grids** (`checkedGrid`, `checkGeometry`): grids from untrusted values, such as arrays sent from Python, with limits on size.
- **Drilled holes** (`readHoleTables`): tables, as CSV text or parsed rows (`parseDbf`'s `header` and `rows`), whose layout is not fixed. Columns are found by name (`detectColumns`); a table without depths is a collar table joined by hole id, and the rest become samples or intervals of a `HoleSet`. Holes are vertical unless both `azimuth` (degrees clockwise from grid north) and `inclination` (degrees from horizontal, -90 straight down) columns give them a `path`, taken from a survey (a table with depths), else from intervals, else from the collar table. `holeOffsetAt` and `holePolyline` follow the path, and `pathFromDirections` builds one. Depths are measured along the hole, and lengths are kept in feet. `propertySummary` gives each property's range or categories.
- **Shapefiles** (`readShpHeader`, `readShx`, `readPoints`, `readMultiPatch`, `parseMultiPatchRecord`): points (types 1, 11 and 21) and multipatch surfaces (type 31) as triangle meshes with a float64 origin. Ring parts are counted but not triangulated; lines and polygons are not read.
- **dBASE tables** (`parseDbf`): attribute tables as typed values and as strings, with each row's record number.

```ts
import { gridReader, readHoleTables, sampleGrid } from '@data-exp-lab/formats';

const grid = await gridReader('zmap').read(bytes, { name: 'top.zmap' });
const z = sampleGrid(grid, x, y)?.z;
const holes = readHoleTables([{ name: 'collars.csv', text }], { unit: 'ft' });
```
