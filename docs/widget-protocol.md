# Notebook widget: protocol 3

The Jupyter widget (`src/widget/`, `python/src/zmap_viewer/`) was written against the first
viewer document: `surfaces`, `boundaries` and `remote` kept apart, and messages that only put and
remove surfaces. The layer model (one `layers` map, any kind from any origin, `SceneEngine.putLayer`)
replaces both. Protocol 3 is the widget on the layer model.

## What changes

| | Protocol 2 | Protocol 3 |
|---|---|---|
| Document | v1: `surfaces`, `boundaries`, `remote` | v2: `layers`, `remote` (fetch settings), `selectedLayers` |
| Put data | `putSurface` | `putLayer`, for surfaces, points, lines and images |
| Remove | `removeSurface`, also for the dataset's own surfaces | `removeLayer`, only for layers put from Python; hide others with `visible` |
| Read data | `get`: a surface or a remote layer's points | `get`: any layer with data (`SceneEngine.layerData`); not images |
| Settings | `set(["surfaces", id, "opacity"], 0.4)` | `set(["layers", id, "opacity"], 0.4)` |

`PROTOCOL_VERSION` goes to 3; each side already refuses a version it does not know.

## Messages from Python

Everything received is untrusted and checked before it reaches the scene, as `surfaceFromMessage`
does now: ids `[a-z0-9_]+`, labels of 1 to 200 characters, finite numbers, buffer sizes that match
the declared shape, and a cap on nodes, points or pixels. No message names a file.

`putLayer` carries `{ id, label, kind }`, the kind's metadata, and its arrays as buffers:

- `surface`: `grid: { nx, ny, xmin, ymin, dx, dy }`, `color`; one float32 buffer, row-major from
  `ymin`, NaN when empty (as `putSurface` is now).
- `points`: `origin: [x, y, z]`, `count`; buffers float32 `positions` (xyz less the origin) and float32
  `elevations` (feet).
- `lines`: `coordinates: 'lonlat' | 'scene'`, `counts` (vertices per line); one float64 buffer of
  x, y pairs.
- `image`: `width`, `height`, `transform: { x0, a, b, y0, d, e }`, `crs: { epsg?, wkt? }`,
  `nodata`, `dtype` (`uint8` or `float32`); one buffer per band, top row first. One band (or a value
  and an alpha) is drawn by value with the layer's `colormap` and `range`; 3 or 4 bands are colour.
  Without a CRS the image is taken to be in the scene's own (`SceneEngine` does this for put layers).

`removeLayer` carries `{ id }`. `get`, `changes` and `view` stay as they are; `files` too.

Large arrays from Python are not limited by Jupyter's 10 MiB message cap on the browser's side, but
a layer from the browser is (that is why `layerParts` splits replies). Puts keep the per-kind caps.

## Python API

- `Viewer.set(path, value)`, `apply`, `camera`, `open_view`, `save_view`, `on_change`: unchanged,
  with paths under `layers`.
- `put_grid(grid)` stays (a `Grid` becomes a surface). New: `put_points(points)`,
  `put_lines(lines, coordinates="lonlat")`, `put_image(array, transform, crs=None, nodata=None)`
  with `array` shaped `(height, width)` or `(height, width, bands)`; and `remove_layer(id)`, which
  replaces `remove_surface`.
- `request_layer(id)` returns a `Grid`, `Points` or `Lines`.
- Layers put from Python are kept by the widget and put again into each new scene (after a reload
  or a new set of files), as surfaces are now.

## Status

- Done: documents v2 in both directions; `putLayer` for surfaces, points and lines; `removeLayer`;
  `get` for surfaces, points and lines; views from Python fitted by `SceneEngine.openView`; layers
  put from Python replayed into each new scene. Dataset layers are hidden, not replaced: a put
  with a dataset layer's id is refused.
- Not yet: `put_image` (the `image` message above), and holes in either direction.
