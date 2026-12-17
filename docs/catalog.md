# Data catalogs

The viewer will search a catalog of data and load what it finds: by text and collection, and by a
region taken from the scene (a picked spot, a box, a drawn boundary, the ground in view, or the
extent of some layers). This page is the plan and records what is built.

## Protocol: STAC

Catalogs are read as STAC (SpatioTemporal Asset Catalog): items with a lon/lat footprint,
properties, and assets that are files. Either a STAC API (searched by the server, `POST /search`
with `intersects`, `bbox`, `collections`, `datetime`, paged by `next` links) or static STAC JSON
(a FeatureCollection of items, searched in the browser).

STAC is what the other tools our users have already speak, so one catalog serves all of them:

- ArcGIS Pro connects to STAC APIs from 3.2 (Insert → Connections → STAC). Its support is aimed at
  rasters; other assets may not load there.
- QGIS (STAC plugin), Python (`pystac-client`, including in a notebook beside the widget),
  JupyterGIS (a STAC browser panel).
- A Girder 5 server can be where the catalog lives: searched directly, or through a STAC API that
  a server plugin serves over its items. See [`girder.md`](girder.md) for the plan.

## Built (`@data-exp-lab/catalog`, `packages/catalog/`)

- `types.ts`: `Catalog` (`collections`, `search`, `next`), `CatalogItem`, `CatalogQuery`,
  `CatalogPage`, regions and footprints as GeoJSON.
- `items.ts`: STAC items read from untrusted JSON (shapes, lon/lat ranges, vertex and asset caps;
  bad items in a page are skipped), and which assets the viewer can load as which layer kind:
  Cloud-Optimized GeoTIFF as `image`, ZMAP as `surface`, CSV tables as `hole`, GeoJSON as `lines`,
  LAS/LAZ as `points`. An item can state its kind with the `zmapviewer:kind` property. Asset hrefs
  resolve against the item's own URL.
- `region.ts`: query regions in lon/lat from a `Selection` (`@data-exp-lab/geo`), the view's
  ground footprint (the engine's view footprint), or a scene box such as layers' extent. Straight
  scene edges are sampled (they curve in lon/lat) and dense drawn outlines are thinned to 1000
  vertices, below what STAC APIs accept in a request.
- `spatial.ts`: footprint–region intersection (bounding boxes first, then containment and edge
  crossings), for static catalogs.
- `stac.ts`: `stacApi` (POST search, collections, `next` links followed only on the same server)
  and `staticCatalog` (one file, loaded once, filtered by region, collection, time and kind, and
  paged here). Responses are capped at 20 MB and 1000 items a page.

All of it takes an injected `fetch`, so a host adds its own credentials, and the tests use none.

## Next

1. **Synthetic catalog.** `npm run synth` writes static STAC items for the synthetic surfaces,
   images and holes, with real footprints, so the rest can be built and tested without a server.
2. **Loading an item.** Each asset kind goes through the reader that exists for it: `openGeoTiff`
   on the asset URL (range requests: the storage must allow the viewer's origin and the `Range`
   header in CORS), the ZMAP reader, `readHoleTables`, `readGeoJson`. The layer is put in with a
   new origin, `catalog`.
3. **Remembering what was loaded.** A saved view should reopen catalog layers. The document holds
   no data and names no files, so it would hold references only: `{ catalog, item, asset }`, resolved
   through a catalog the viewer is configured with. To decide: whether this is part of the document
   (and its schema) or a separate "scene" file, as the desktop app's scenes are.
4. **Selection in the document,** as `@data-exp-lab/geo`'s `Selection` anticipates, so a region is something
   a person sets: it is saved with views, and the notebook widget's Python side sees it.
5. **Drawing a boundary:** clicks on a surface (or the flat plane) add vertices to a polygon
   selection; Escape cancels, double-click closes.
6. **Catalog panel:** a catalog and collection picker, text, time, and "search in: view / selection /
   selected layers"; results as a list and as footprint outlines in the scene (a lines layer);
   hovering one highlights the other; "Add" loads it.

## Security

- Everything a catalog returns is untrusted and checked before use (see above).
- Asset URLs come only from catalog responses. Before a fetch, they should be checked against the
  catalog's allowed origins, so a catalog cannot point the viewer at arbitrary hosts with the
  user's credentials.
- Tokens (a Girder API key, an OAuth token) are added by the host's `fetch` for the catalog's own
  origin. They are never stored in documents, saved views or links.
- The restricted dataset's catalog is never queried by AI tools; tests use fakes and the synthetic
  catalog.

## A bespoke Jupyter environment?

The idea: a JupyterLab build with the viewer as a panel, a catalog browser in the sidebar, and
providers, tokens and windows that talk through Jupyter. Recommendation: **not now.** Make the
catalog the shared centre instead, and keep each front end thin.

- **Cost.** JupyterLab extensions follow JupyterLab's own extension API, which has changed between
  major versions. They need prebuilt packaging, and usually a JupyterHub with an auth provider and a token
  service so the kernel and the browser can both reach the catalog. Every cross-window message
  is another untrusted channel to validate. A team that builds such a platform maintains it from then on.
- **Reach.** Our users work in ArcGIS Pro. A Jupyter-only environment helps only those who
  move into notebooks; a STAC catalog reaches ArcGIS Pro, QGIS, the web viewer, the desktop app and
  notebooks at once.
- **What we already have covers the notebook case.** The widget mirrors the viewer document in
  Python. Once selections live in the document (step 4), a boundary drawn in the widget is
  `v.document["selection"]` in Python. From there, `pystac-client` queries the same catalog, and
  arrays go back with `put_*`. The kernel talks to the catalog with its own credentials, and no
  message between them names a file.
- **Where it would pay off:** many people working in one hosted environment, with heavy server-side
  processing next to the data, and a need to share notebooks and views inside it. At that point,
  adopt an existing platform rather than build one. Two to consider: JupyterGIS, which already has
  a STAC browser and collaborative editing and could host the viewer as a 3D view; or a
  science-platform model (a portal, notebooks and APIs behind one token service).
