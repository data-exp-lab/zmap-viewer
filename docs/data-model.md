# One data model for the tree, SQL, Python, scripts and modifiers

A plan for #80 (one way to address data everywhere), #81 (modifiers), #82 (scripts as items) and
#84 (remote sources and the layers they fetch). These four are one change seen from four sides:
the layer tree becomes the one list of everything there is, and SQL, Python, modifiers and saved
views all name things the same way.

Decided:
- Modifiers run on DuckDB SQL first.
- A remote fetch makes its own layers.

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
  - holes: two tables per set, `<set>_collars` (hole, x, y, elevation, metadata) and `<set>_intervals` (hole, from, to, properties). These are the shape GEOSTORM already has;
  - grids: `<id>` as nodes (`i, j, x, y, z`) only when asked, because a grid can be millions of rows;
  - lines: `<id>` as vertices (`feature, part, seq, x, y`) and their properties.
- **One source for the tables:** a single function makes a table from a layer's data. DuckDB and Python both read through it, so the SQL and Python rows match. This is the "same data as Python" point from #75.
- **Coordinates:**
  - every table states its CRS: scene CRS for `x, y`, and lon/lat where the data came that way;
  - a table can be asked for in another CRS (`viewer.data(id, crs="EPSG:4326")`; in SQL, a `<id>_lonlat` view);
  - input that arrives in UTM or lon/lat is placed through `lonLatProjector`/`sceneToRasterCrs`, as hole schemas now do;
  - the CRS is recorded per item, not guessed per reader.
- **Insertion:** `put` takes any kind, not only surfaces and points. A put item can say what it is (`kind`, and a `schema` for holes), so a CSV can be inserted as holes.

## Modifiers (#81)

A **modifier** is a named step on an item: it reads one or more inputs and gives one output item.
The output is a layer like any other: drawn, queryable and modifiable again.

```jsonc
// in the document, by output id
"modifiers": {
  "boreholes": {
    "op": "sql",                       // the engine; only "sql" at first
    "inputs": { "raw": "upload_csv" }, // names the query uses → item ids
    "query": "SELECT api AS hole, utm_x AS x, ... FROM raw",
    "as": { "kind": "holes", "schema": "isgs-geostorm" }, // what the result is
    "enabled": true
  }
}
```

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
- **Storage:** scripts go in the document, so saved views and shared sessions carry them. Each is capped (64 kB) so a view stays under 1 MB.
- **Scripts as modifiers:** a SQL script can be used as a modifier (`op: "sql", script: <id>` in place of an inline query), so a query worked out in the editor becomes a step without copying it.
- **Python:** Python scripts stay runnable from the Python panel only. Running Python as a modifier needs Pyodide in a worker and sandboxing decisions; that is later.

## Remote sources and what they fetch (#84)

As decided: **a fetch makes layers**.

- **The source:** a remote source stays in the tree, under **Remote** or as a source item. Its properties are only the fetch settings: area, budget, resolution, and re-fetch for the current view.
- **The results:** each fetch result is a layer of the dataset, with its own display settings (colormap, point size, height) and the usual SQL, Python and modifiers.
  - It keeps a link to its source and the area and settings it was fetched with, so it can be fetched again for a new view.
  - "Follow the view" is an option on the result: when on, re-fetches replace its data, as today.
- **In views:** the document stores the result's settings and its fetch parameters, never the data. Opening the view fetches again, unless the result was saved locally (later, with Girder workspaces).

## Order of work

Each step is a separate PR that stands on its own:

1. **One table source:** each layer's table made in one place; SQL and Python both read through it. Holes and lines get tables. (#80)
2. **`viewer.data(id)` in Python, and `put` of any kind** with a CRS and a hole schema. (#80)
3. **Fetched layers:** the remote source split from its results, with the link back for re-fetch. (#84)
4. **Scripts in the document and the tree;** the editors switch between them. (#82)
5. **Modifiers:** the document field, the SQL engine, the stack, and the first catalog entry, CSV → boreholes. (#81)
6. **More catalog entries,** and plugin-contributed modifiers.

## Open questions

1. **Grids as tables:** should SQL see every grid node by default (big), or only when a grid is asked for by name?
2. **Python as a modifier:** is a Python step worth Pyodide in a worker, or should Python remain an editor that can `put` results?
3. **Result naming:** should a fetch result be named after the source plus the time, or a name the user gives at fetch time (via the new prompt)?
4. **Hole tables:** are the GEOSTORM table names `collars` and `intervals` right, or should they follow GEOSTORM's "header" and "lithology"?
