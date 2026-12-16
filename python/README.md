# zmap-viewer for Jupyter

The [zmap-viewer](../README.md) scene as a Jupyter widget ([anywidget](https://anywidget.dev)). The viewer runs in the output cell; its document (what is shown and how, and the camera; see [`schemas/viewer-document.schema.json`](../schemas/viewer-document.schema.json)) is mirrored in Python, so either side can change it.

## Install (from this repository)

```bash
npm install && npm run build:widget     # builds src/zmap_viewer/static/ (not committed)
cd python && uv sync                    # the package, JupyterLab and the test tools
uv run jupyter lab
```

JupyterLab must run from the same environment as anywidget: its front-end extension comes with the anywidget package. A JupyterLab from somewhere else (another uv tool, conda, the system) opens the notebook but fails to show the widget with "Exception opening new comm". To use your own JupyterLab instead, install this package into its environment (`pip install -e python`) and restart it.

The widget bundle is built output, like `dist/`: it is never committed, and building a wheel fails without it.

## Use

```python
from zmap_viewer import ZmapViewer, Grid

v = ZmapViewer(".synthetic/")          # a dataset folder, same layout rules as the web viewer
v                                      # show it (last line of a cell)

v.set("scene.verticalExaggeration", 40)
v.set(["surfaces", "layer_1_top", "opacity"], 0.4)
v.document["camera"]                   # follows the browser; v.camera = {...} moves it
v.on_change(lambda changes: print(changes))
v.save_view("view.json"); v.open_view("view.json")

ZmapViewer(".synthetic/", panel=False) # scene only: Python is the only way to change it
```

Surfaces from arrays: values are elevations in feet (positive up; `positive="down"` for depths), on a regular grid in the projected CRS, with NaN for empty nodes. `crs` is WKT as in a `.prj` file, or anything with `to_wkt()` such as a `pyproj.CRS`.

```python
g = Grid("top", z, xmin=x0, ymin=y0, dx=dx, dy=dy, label="Top")      # z[row, col], row 0 at ymin
g = Grid.from_coords("top", z, x=xs, y=ys)                           # evenly spaced 1-D coordinates
v = ZmapViewer(grids=[g], crs=wkt)
v.add_grid(Grid("base", z2, xmin=x0, ymin=y0, dx=dx, dy=dy))         # reloads, keeps the view
```

The widget leaves out the 3DEP lidar layer for now: it decodes in a web worker, which a widget loaded from a `blob:` URL cannot start. Sharing viewpoints is turned off in the widget.

## Security

- Data goes from this kernel to the browser showing the cell, and nowhere else. The widget does not contact the signalling relays that sharing uses.
- Python reads only the dataset folder it is given, and only the files the layout names (paths that leave the folder, and links out of it, are refused). Messages from the browser never name files.
- Everything the browser sends is checked against the document schema (with bounded numbers and a 1 MB limit) before Python's copy changes. Invalid messages are ignored and logged.
- Sharing stays off in the widget. Turned on, a follower's camera could reach the kernel when the presenter follows them. That is bounded by the schema, but turning it on needs its own review.

## Tests

```bash
cd python && uv run --group dev pytest
```
