# @data-exp-lab/tables

Tables of samples and points as typed columns, in the memory layout Apache Arrow uses.

- **Columns** (`Column`, `ColumnTable`): numbers in a `Float64Array` (`NaN` where empty), or categories as `Int32Array` codes into their names (`-1` where empty). `summarizeColumn` gives a column's range or categories, `rowRecord` one row by column name, and `takeRows` a subset of rows.
- **Delimited text** (`readDelimited`): CSV, TSV and the like, with the first row naming the columns. The delimiter is found from the header (comma, tab, semicolon or pipe) unless given. A column is numbers when every value is a number or empty (`''`, `NA`, `N/A`, `NaN`, `null`, `none`, `-`), and categories otherwise. Blank or repeated names are made unique. Limits: 5 million rows, 1,000 columns, 100,000 categories a column.
- **Column roles** (`detectRoles`): which columns are x/easting, y/northing, z/elevation, depth, longitude, latitude and id, found from their names. Case, punctuation and a trailing unit are ignored, so `Easting (ft)` and `easting_ft` are both x.
- **From Arrow** (`fromArrow`): an Arrow table (a DuckDB result) back into columns; integers, decimals, dates and times become numbers, strings and booleans categories, and other types are listed in `skipped`.
- **Arrow** (`toArrow`): a `ColumnTable` as an Apache Arrow table: `Float64` for numbers and `Dictionary<Int32, Utf8>` for categories, with empty values as nulls. The value arrays are not copied. `apache-arrow` is loaded the first time this is called. DuckDB-WASM, deck.gl (through GeoArrow layers), pyarrow and polars read the result.

```ts
import { detectRoles, readDelimited, toArrow } from '@data-exp-lab/tables';

const table = readDelimited(text);
const roles = detectRoles(table.columns.map((c) => c.name)); // { x: 'easting', y: 'northing', z: 'elev', ... }
const arrow = await toArrow(table);
```

See `docs/data-plugins.md` in the viewer for how data types use it.
