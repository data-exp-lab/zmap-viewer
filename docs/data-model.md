# One data model for the tree, SQL, Python, scripts and modifiers

A plan for #80 (one way to address data everywhere), #81 (modifiers), #82 (scripts as items) and
#84 (remote sources and the layers they fetch). These four are one change seen from four sides:
the layer tree becomes the one list of everything there is, and SQL, Python, modifiers and saved
views all name things the same way.

Decided:
- Modifiers run on DuckDB SQL first; Python modifiers follow.
- A remote fetch makes its own layers, named with temporary slugs for now.
- SQL sees every grid; the editor starts on the item being looked at.
- Hole tables use GEOSTORM's names, header and lithology.
- An item's coordinate system can be changed after it is read in.

Open questions are at the end.

## Where things are now

- **Layers:** the engine's registry holds every layer, whatever its origin: dataset, put (from Python), bundled or remote. The tree lists them by origin; user groups (#79) sit above.
- **SQL:** sees each loaded `data` layer's table and each point layer's points, named from the layer id (`src/sql/catalog.ts`). Grids, holes, lines and images are not tables.
- **Python:** `viewer.surfaces()`, `get(id)`, `points(id)` and `put(...)`: surfaces and points only, by layer id.
- **Remote:** a remote source is one layer. Each fetch replaces its points, and the fetch controls and the display settings share one properties panel.
- **The editors:** one buffer each, held in component state, not in the document.

## Addressing (#80)

Every item has one **id**, the layer id the document already uses, and one **kind**. Every place
uses that pair:

| Place | Address | Example |
| --- | --- | --- |
| Document | `layers[id]` | `layers.synthetic_holes_H012` |
| SQL | a table or view named by the id | `SELECT * FROM synthetic_samples` |
| Python | `viewer.data(id)` → a typed object | `viewer.data("synthetic_samples").table` |
| Modifiers, scripts | `input: id` | `{"input": "raw_csv"}` |

- **Tables by kind**, so SQL and Python see the same rows:
  - points: `x, y, z` and the channels, as now;
  - holes: two tables per set, named as GEOSTORM names them: `<set>_header` (hole, x, y, elevation, metadata) and `<set>_lithology` (hole, from, to, z_from, z_to, x, y, properties) and `<set>_samples` (hole, depth, z, x, y, properties);
  - grids: `<id>` as nodes (`i, j, x, y, z`). Every grid is listed. Its table is made when a query first names it, since a grid can be millions of rows;
  - lines: `<id>` as vertices (`feature, part, seq, x, y`) and their properties.
- **One source for the tables:** a single function makes a table from a layer's data. DuckDB and Python both read through it, so the SQL and Python rows match. This is the "same data as Python" point from #75.
- **Coordinates:**
  - every table states its CRS: scene CRS for `x, y`, and lon/lat where the data came that way;
  - a table can be asked for in another CRS (`viewer.data(id, crs="EPSG:4326")`; in SQL, a `<id>_lonlat` view);
  - input that arrives in UTM or lon/lat is placed through `lonLatProjector`/`sceneToRasterCrs`, as hole schemas now do;
  - the CRS is recorded per item, not guessed per reader;
  - it can be changed after the item is read in, and the item is placed again. For holes, this works per hole, so holes from different UTM zones in one set can each be given their zone.
- **Insertion:** `put` takes any kind, not only surfaces and points. A put item can say what it is (`kind`, and a `schema` for holes), so a CSV can be inserted as holes.

## Modifiers (#81)

A **modifier** is a named step on an item: it reads one or more inputs and gives one output item.
The output is a layer like any other: drawn, queryable and modifiable again.

```jsonc
// in the document, by output id
"modifiers": {
  "boreholes": {
    "label": "Boreholes",
    "op": "sql",                                     // the engine; only "sql" at first
    "inputs": { "collar": "holes_collar", "intervals": "holes_geol" }, // names the query uses → tables
    "query": "SELECT c.*, i.* EXCLUDE (\"api\") FROM intervals AS i JOIN collar AS c ON ...",
    "script": null,                                  // or a SQL script's id, used in place of query
    "as": { "kind": "holes", "schema": "isgs-geostorm", "crs": null }, // what the result is
    "enabled": true
  }
}
```

As built: inputs name tables (as the SQL panel lists them), bound for each run as temporary views; holes outputs are layers `<id>:<hole>` grouped as `<id>`; raw CSVs come in as standalone tables (session only). Each modifier makes one item; a stack is modifiers reading each other's outputs, run in dependency order as their inputs change.

- **Engine:** DuckDB SQL, already loaded, sandboxed and identical in Python (`duckdb`). Arquero or Polars could be added later as other `op`s behind the same interface.
- **Stack:** an item's modifiers run in order, like Blender's stack. Each one's output can be the next one's input. Turning one off shows the data before it.
- **Catalog:** a modifier template is a parameterized query with a title and typed parameters, contributed by plugins (`ViewerPlugin.modifiers`). The first entries:
  - **CSV → boreholes** (by hole schema, with the column map editable);
  - **reproject x/y**;
  - **filter rows**;
  - **derive a column**;
  - **points → grid** (later; it needs a gridding step, not just SQL).
- **The worked case:**
  1. Drop a raw CSV; it comes in as a table.
  2. Choose "CSV → boreholes" from the catalog. The template matches the header against the hole schemas and fills the column map.
  3. The output is a hole set, drawn and in the logs.
  4. Editing the map reruns the query.
- **In views:** the modifier definitions are in the document, but data never is. Opening a view reruns the stack from the inputs. If an input is missing, its outputs are reported like other missing ids.
- **Cost:** a modifier reruns when its query, its parameters or an input changes, and outputs are cached by those. Large results run off the main thread, since DuckDB already runs in a worker.

## Scripts and queries as items (#82)

- **Scripts in the tree:** SQL queries and Python scripts become items under a **Scripts** section, with a name, a language and a text. They can be selected, grouped (#79) and renamed (the new `ctx.commands.prompt`).
- **Editors:** the SQL and Python panels edit the selected script. Switching scripts switches buffers, and unsaved edits are kept per script for the session.
- **Starting point:** a new query starts on the item being looked at (the selected layer): `SELECT * FROM <it> LIMIT 100`.
- **While writing:** the tables and their columns stay in view beside the editor. A table or column can be dragged into the query, as clicking already inserts it, and the editor completes names.
- **Storage:** scripts go in the document, so saved views and shared sessions carry them. Each is capped (64 kB) so a view stays under 1 MB.
- **Scripts as modifiers:** a SQL script can be used as a modifier (`op: "sql", script: <id>` in place of an inline query), so a query worked out in the editor becomes a step without copying it.
- **Python modifiers:** a Python script can be a modifier too (`op: "python"`). It runs in the Pyodide worker the Python panel already uses, reads its inputs as tables and returns one. It comes after the SQL modifiers.

## Remote sources and what they fetch (#84)

As decided: **a fetch makes layers**.

- **The source:** a remote source stays in the tree, under **Remote** or as a source item. Its properties are only the fetch settings: area, budget, resolution, and re-fetch for the current view.
- **The results:** each fetch result is a layer of the dataset, with its own display settings (colormap, point size, height) and the usual SQL, Python and modifiers.
  - It is named with a temporary slug (`<source>-1`, `<source>-2`, …) that can be renamed.
  - It keeps a link to its source and the area and settings it was fetched with, so it can be fetched again for a new view.
  - "Follow the view" is an option on the result: when on, re-fetches replace its data, as today.
- **In views:** the document stores the result's settings and its fetch parameters, never the data. Opening the view fetches again, unless the result was saved locally (later, with Girder workspaces).

## Order of work

Each step is a separate PR that stands on its own:

1. **One table source:** each layer's table made in one place; SQL and Python both read through it. Holes and lines get tables. (#80) Done.
2. **`viewer.data(id)` in Python, and `put` of any kind** with a CRS and a hole schema. (#80) Done: `put_table`, `put_points`, `put_holes`.
3. **Fetched layers:** the remote source split from its results, with the link back for re-fetch. (#84) Done; "follow the view" on a kept layer is not.
4. **Scripts in the document and the tree;** the editors switch between them. (#82) Done.
5. **Modifiers:** the document field, the SQL engine, the stack, and the first catalog entry, CSV → boreholes. (#81) Done.
6. **Python modifiers,** more catalog entries, and plugin-contributed modifiers. Python modifiers and plugin templates done (`op: "python"`: inputs as `Table` variables, the script sets `result`); more catalog entries (reproject x/y, derive a column, points → grid) to come.

## Open questions

None at the moment; the answers are under "Decided" above.
