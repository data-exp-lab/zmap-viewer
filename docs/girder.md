# Girder 5: catalog, data and workspaces

The plan for using a [Girder 5](https://github.com/girder/girder) server as the place where georeferenced data is found, read and kept, together with the catalog work in [`catalog.md`](catalog.md). It records what is built and what is next. Facts about Girder are from the 5.0 source (`girder` 5.0.27 on PyPI). Check them again against the deployed version.

## What Girder gives us, and what it does not

- **Data hierarchy and access.** Users and collections hold folders, folders hold items, and items hold files. Access is set on folders and collections (`PUT /folder/{id}/access`), for users, groups or the public. Items take their folder's access.
- **Metadata.** Items and folders carry free-form JSON in `meta`. It can be set when the item is created (`POST /item` with `metadata`) or later (`PUT /item/{id}/metadata`).
- **Search.** `GET /resource/search?q=&mode=&types=[...]&parentType=&parentId=` runs a registered search mode. The core modes are `text` (MongoDB full-text over name and description) and `prefix`. **Metadata is not searched**, and there is no spatial query. Plugins add modes on the server (`girder.utility.search.addSearchMode`), and a mode may take a hierarchy restriction (`parentType`, `parentId`).
- **Files.** `GET /file/{id}/download` answers HTTP range requests. Since 5.0.21, `GET /item/{id}/download` does too. Uploads are `POST /file` (a small file can go in that request's body), then `POST /file/chunk` and `POST /file/completion`.
- **Auth.** Each request sends a `Girder-Token` header. Tokens come from a login (`GET /user/authentication`), from an API key (`POST /api_key/token`, which can be limited to scopes such as `core.data.read`), or from the OAuth plugin.
- **CORS** is off until `core.cors.allow_origin` is set. The default allowed headers do not include `Range`, and the exposed headers do not include `Content-Range`. Both are needed before a browser on another origin can read COGs and other ranged files.

## Where location and extent live: the metadata convention

Each georeferenced item carries its location in `meta`. The viewer reads one convention by default, `meta.geo`, described by [`schemas/girder-item-meta.schema.json`](../schemas/girder-item-meta.schema.json):

```json
{
  "geo": {
    "footprint": { "type": "Polygon", "coordinates": [[[-88.6, 39.0], [-88.0, 39.0], [-88.0, 39.6], [-88.6, 39.6], [-88.6, 39.0]]] },
    "bbox": [-88.6, 39.0, -88.0, 39.6],
    "crs": "EPSG:3435",
    "extent": [600000, 1100000, 800000, 1300000]
  },
  "kind": "image",
  "datetime": "2024-05-01T00:00:00Z"
}
```

- **`footprint`** is GeoJSON in WGS84 lon/lat (a Polygon, MultiPolygon or Point), as in STAC. It is what spatial search uses.
- **`bbox`** is `[west, south, east, north]` in degrees.
- **`crs`** and **`extent`** describe the data in its own CRS, for display.
- **`kind`** is the layer kind the viewer shows it as, as STAC items say with `zmapviewer:kind`. The asset types work it out when it is absent.

The metadata on the server we will use is not settled yet. So the viewer reads metadata through a **mapping** (which paths hold the footprint, bbox, CRS and kind), and also accepts common shapes: `meta.geometry`, `meta.footprint`, `meta.bbox` as an array or as `{west, south, east, north}`. When the server's keys are known, they become that server's mapping, with no code change.

## Searching the catalog

The viewer searches Girder through the same `Catalog` interface as STAC (`@data-exp-lab/catalog`). There are three levels, and the viewer uses the best one the server offers:

1. **Geo search mode (server plugin).** The `zmapviewer` Girder plugin adds a search mode, `zmapviewer_geo`. Its `q` is JSON: `{ "intersects": <GeoJSON>, "bbox": [...], "text": "...", "kinds": [...], "datetime": "a/b" }`.
   - It queries `meta.geo.footprint` with `$geoIntersects`, using a 2dsphere index the plugin creates.
   - It filters by the user's access, as the core modes do.
   - It works inside a collection or folder (`parentType`, `parentId`).
   - It is the right choice for large catalogs.
2. **Text search, filtered in the browser.** On a server without the plugin, the viewer runs `mode=text` (or `prefix`) over items, inside the catalog's root folder or collection. It then keeps the items whose footprint meets the region (`intersects` in `packages/catalog/src/spatial.ts`). This needs no server change. It is bounded: the first 1,000 matches are checked.
3. **Listing a catalog folder.** With no text, the viewer lists the catalog folder's items (`GET /item?folderId=`, paged, bounded) and filters them the same way. This suits small catalogs, and it is what the synthetic seed uses.

The plugin also serves the catalog as a **STAC API** (`/api/v1/stac`: landing page, collections from Girder collections, `/search` over items with footprints). Through it, ArcGIS Pro, QGIS, pystac-client and JupyterGIS reach the same catalog, and the viewer can use `stacApi` against it. STAC items' assets are the item's files, linked by their download URLs.

## Reading data: client side and server side

**Client side** (the default): the browser reads files from Girder with range requests, the way it reads them from any server. This covers COG images, LAZ/COPC point clouds and Parquet tables, as well as whole files: ZMAP grids, CSV tables and GeoJSON.
- Each asset's `href` is `/api/v1/file/{id}/download`.
- The token goes in the `Girder-Token` header, added by a `Fetch` scoped to the Girder origin. Loaders already take an injected `Fetch` (`openGeoTiff(url, fetch)`, `loadDataset`), so no loader changes.
- Tokens never go in URLs, because URLs end up in logs, history and shared links.
- **A Girder folder as a dataset.** A folder whose files follow the dataset layout (`layout.json`, `surfaces/`, …) opens like a local folder: a `Fetch` maps the layout's relative paths to files in the folder tree.
- **S3 assetstores** answer downloads with a redirect to a signed S3 URL. The bucket then needs the same CORS rules, and range requests carry through the redirect.

**Server side** (later, when data is too large for the browser):
- **Image tiles:** large rasters through `large_image`'s tile endpoints (`/item/{id}/tiles/zxy/{z}/{x}/{y}`), as a tiled image source next to COG.
- **Queries near the data:** SQL over large point tables (DuckDB in a Girder worker job), with the browser getting the result as Arrow. The SQL panel's interface (`SqlDatabase`) does not depend on where the query runs.

Neither changes the document. Both are sources behind the same layer kinds.

## Workspaces: views and results

A **workspace** is a folder where a person keeps views and results:
- **Personal:** `zmap-viewer/` in the user's `Private` folder, created on first save.
- **Shared:** a folder in a Girder collection, with access through a Girder group. A project or team gets a collection, or a folder in one.
- **Sharing:** Girder sets access on folders, not items. To share a view, a person saves or copies it into a shared workspace; a folder's access can also be opened to a group or made public. The viewer lists the workspaces the user can write to (`GET /folder` under their user and the collections they can write).

What is saved:
- **A view:** an item named by the person, holding `view.json` (the viewer document, as `Save view` writes it) and a thumbnail PNG.
  - `meta.zmapviewer` records `{ "type": "view", "schema": <document version>, "dataset": <dataset reference> }` and the catalog items it shows.
  - `meta.geo.footprint` is the ground in view.
  - So **views are found by location** through the same search as data.
- **A result:** an item holding the data and how it was made.
  - Data: a SQL result as CSV now, and Parquet or Arrow when the tables package writes them.
  - `meta.zmapviewer` records `{ "type": "result", "kind": "points", "query": <SQL>, "sources": [<catalog references>] }`.
  - `meta.geo` is the result's extent.
  - A result reopens as a layer, and it is also an ordinary catalog item.
- **Not saved:** a view holds no data and names no files. Catalog layers in a view are references (`{ catalog, item, asset }`), resolved through a catalog the viewer is configured with. Tokens are never saved anywhere.

Interface (`Workspace` in the viewer): `list()`, `saveView(document, thumbnail)`, `openView(id)`, `saveResult(table, provenance)`, `openResult(id)`. There are two implementations: Girder, and local files (today's Save view and Open view).

## Signing in

- **Connection:** a server's URL and label live in settings (preferences, not the document).
- **Sign in:**
  - with Girder's login, or with a personal API key exchanged for a token scoped to `core.data.read` (plus `core.data.write` for workspaces);
  - with OAuth through Girder's plugin, when the deployment uses it.
- **Token storage:** the token is kept in `sessionStorage` (forgotten when the tab closes) and sent only to that server's origin.
- **Desktop app:** the OS keychain, later.
- **Notebook:** `girder_client` with the user's own API key. The widget never receives the token.

## Python and other tools

- **Notebook:**
  - search: `girder_client` with `resource/search` and `mode=zmapviewer_geo`, or pystac-client against the plugin's STAC API;
  - views and results: `zmap_viewer.girder.save_view(gc, folder, v.document)` and `open_view`;
  - nothing in a widget message names a file or carries a token.
- **ArcGIS Pro and QGIS:** through the STAC API, once the plugin serves it.

## Restricted data

The Girder server will hold the restricted dataset. AI tools never query it, sign in to it or read its contents.
- Code and tests use a fake Girder (an in-memory implementation of the REST calls used here).
- Live checks run only against a local Girder seeded from `.synthetic/` (`scripts/girder/`).
- Item names, footprints and metadata from the real server never go into code, tests, docs or commits.

## Steps

Built here, or in pull requests as they open:

1. **Catalog package (`@data-exp-lab/catalog`):** STAC search by region, moved from `src/catalog/`, with this plan and the metadata schema.
2. **Girder client and catalog (`@data-exp-lab/girder`):**
   - a typed REST client over an injected `Fetch`;
   - the metadata mapping;
   - `girderCatalog` (search levels 1–3, detected);
   - a folder as a dataset `Fetch`;
   - tests against a fake Girder.
3. **Workspaces:** the `Workspace` interface, with Girder and local implementations.
4. **Girder plugin (`girder-plugin/`, Python):** the `zmapviewer_geo` search mode, the 2dsphere index, a metadata check on save, and later the STAC API.
5. **Local Girder for development:** a compose file (Girder 5 and MongoDB) and a script that uploads `.synthetic/` with footprints.
6. **Viewer UI** (Reka UI):
   - a Catalog panel: server, search text, "search in: view / selection / layers", results in a list and as outlines in the scene, and "Add";
   - a Workspace panel: save and open views, save a SQL result, and pick personal or shared.
7. **Catalog layers in the document:** references, in the schema, so saved views reopen them.

To decide when the server is up:
- The metadata keys the server uses. They become its mapping.
- Whether the plugin can be installed there. Without it, search uses levels 2 and 3.
- The CORS settings, and whether the assetstore is S3.
- Which collections are the catalog's roots, and which groups own shared workspaces.
