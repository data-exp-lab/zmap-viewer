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
v.set(["layers", "layer_1_top", "opacity"], 0.4)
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
```

### Layers out of the view and back in

```python
req = v.request_layer("layer_2_top")     # a surface -> Grid; points (the DEM) -> Points; lines -> Lines
# next cell: the browser answers once the asking cell has finished
g = req.result()

from scipy.ndimage import uniform_filter
v.put_grid(g.with_values(uniform_filter(g.values, 5), id="smooth", label="Smoothed"))  # a new surface
v.put_grid(g.with_values(uniform_filter(g.values, 9), id="smooth"))   # replaces it in place, keeps its settings and the camera
v.set(["layers", "layer_2_top", "visible"], False)                    # the dataset's own layers are hidden, not replaced
v.remove_layer("smooth")                                              # only layers put from Python

from zmap_viewer import Lines, Points
v.put_points(Points("wells", "Wells", "", x, y, z))                   # x, y in the scene CRS, z in feet
v.put_lines(Lines("faults", [np.array([[lon0, lat0], [lon1, lat1]])]))  # lon/lat; coordinates="scene" for x, y

dem = v.request_layer("isgs-statewide-dem")   # after fetching it in the panel
# next cell
pts = dem.result()                            # x, y in the scene CRS, z in feet, plus pts.attribution
v.put_grid(pts.to_grid("dem_on_top", like=g)) # binned (mean per node) onto a surface's nodes
```

The kernel reads widget messages only between cells, so `result()` in the cell that asked raises; read it in the next cell, or pass `callback=`. Layers put from Python come back when the widget is shown again. Remote layers come back as the points the viewer last fetched: the DEM is reprojected from its own raster, so it is points, not a grid; `Points.to_grid` bins them.

### Theme

`ZmapViewer(..., theme="auto")` (the default) follows JupyterLab's or VS Code's light or dark theme, then the system's; `"light"` and `"dark"` fix it. `v.theme = "light"` changes it live.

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
