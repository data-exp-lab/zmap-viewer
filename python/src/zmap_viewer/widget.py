"""The notebook widget: the viewer running in the output cell, with its document mirrored in Python."""

from __future__ import annotations

import copy
import itertools
import json
import logging
import re
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

import anywidget
import jsonschema
import traitlets

from .dataset import dataset_files
import numpy as np

from .grids import Grid, Lines, Points, grids_dataset

STATIC = Path(__file__).parent / "static"
PROTOCOL_VERSION = 3
#: Largest document accepted from the browser, as JSON, matching the viewer's limit for saved views.
MAX_DOCUMENT_BYTES = 1_000_000
#: Largest part of a layer the browser sends (it splits larger ones), and most parts in one layer.
MAX_PART_BYTES = 4 * 1024 * 1024
MAX_PARTS = 256
#: Largest layers sent to the viewer, matching its limits.
MAX_SURFACE_NODES = 25_000_000
MAX_POINTS = 20_000_000
MAX_LINE_VERTICES = 5_000_000
MAX_LINES = 1_000_000

_ID = re.compile(r"^[a-z0-9_]+$")
_HEX = re.compile(r"^#[0-9a-fA-F]{6}$")

log = logging.getLogger(__name__)

Change = dict[str, Any]


def _with_point_coloring(view: Any) -> Any:
    """A saved view from before point layers could be colored by a channel colors them by elevation, as the viewer reads it."""
    if not isinstance(view, dict) or view.get("v") != 2 or not isinstance(view.get("layers"), dict):
        return view
    layers = {}
    for id, layer in view["layers"].items():
        if isinstance(layer, dict) and layer.get("kind") == "points" and "colorBy" not in layer and "range" not in layer:
            layer = {**layer, "colorBy": None, "range": None}
        elif isinstance(layer, dict) and layer.get("kind") == "image" and "height" not in layer:
            layer = {**layer, "height": None}
        elif isinstance(layer, dict) and layer.get("kind") == "hole" and "crs" not in layer:
            layer = {**layer, "crs": None}
        elif isinstance(layer, dict) and layer.get("kind") == "mesh" and "filter" not in layer:
            layer = {**layer, "filter": None}
        layers[id] = layer
    scene = view.get("scene")
    if isinstance(scene, dict) and "scaleBar" not in scene:
        # Documents from before the scale bar have it hidden.
        scene = {**scene, "scaleBar": {"visible": False, "at": None}}
    # Documents from before layer groups have none.
    return {"groups": [], "fetched": {}, "scripts": {}, "modifiers": {}, "stacks": {}, "charts": {}, "measurement": {"points": [], "on": []}, **view, "scene": scene, "layers": layers}


def _load_schema() -> dict:
    path = STATIC / "viewer-document.schema.json"
    if not path.is_file():
        raise RuntimeError(f"{path} is missing: run `npm run build:widget` in the zmap-viewer repository")
    return json.loads(path.read_text())


def _path(path: str | Sequence[str]) -> list[str]:
    keys = path.split(".") if isinstance(path, str) else list(path)
    if not keys or not all(isinstance(k, str) and k for k in keys):
        raise ValueError(f"invalid document path {path!r}")
    return keys


def _check_id(id: Any) -> None:
    if not (isinstance(id, str) and _ID.match(id) and len(id) <= 200):
        raise ValueError(f"layer id {id!r} must be [a-z0-9_]+")


def _set_in(doc: dict, keys: list[str], value: Any) -> None:
    node = doc
    for k in keys[:-1]:
        if not isinstance(node, dict) or k not in node:
            raise KeyError(f"no such key: {'.'.join(keys)}")
        node = node[k]
    if not isinstance(node, dict):
        raise KeyError(f"no such key: {'.'.join(keys)}")
    node[keys[-1]] = copy.deepcopy(value)


class LayerRequest:
    """A layer asked of the viewer. The browser answers once the cell that asked has finished
    running (the kernel reads its messages between cells), so read :meth:`result` in a later cell,
    or pass a callback."""

    def __init__(self, id: str) -> None:
        self.id = id
        self._done = False
        self._value: Grid | Points | Lines | None = None
        self._error = ""
        self._callbacks: list[Callable[[LayerRequest], None]] = []

    def done(self) -> bool:
        return self._done

    def result(self) -> Grid | Points | Lines:
        """A surface as a :class:`Grid`, points (such as a remote layer's) as :class:`Points`, or
        lines as :class:`Lines`."""
        if not self._done:
            raise RuntimeError(
                f"layer {self.id!r} has not arrived yet: the viewer answers after this cell finishes; "
                "read it in the next cell"
            )
        if self._error:
            raise LookupError(self._error)
        assert self._value is not None
        return self._value

    def add_done_callback(self, fn: Callable[[LayerRequest], None]) -> None:
        if self._done:
            fn(self)
        else:
            self._callbacks.append(fn)

    def _finish(self, value: Grid | Points | Lines | None, error: str = "") -> None:
        self._done, self._value, self._error = True, value, error
        for fn in self._callbacks:
            try:
                fn(self)
            except Exception:
                log.exception("zmap viewer: layer callback failed")

    def __repr__(self) -> str:
        state = "pending" if not self._done else (f"error: {self._error}" if self._error else type(self._value).__name__)
        return f"<LayerRequest {self.id!r}: {state}>"


class ZmapViewer(anywidget.AnyWidget):
    """The ZMAP viewer in a notebook cell.

    Give it a dataset folder (same layout rules as the web viewer) or a list of :class:`Grid` with
    a ``crs``. Once shown, ``document`` holds what the viewer shows; change it with :meth:`set`,
    or by hand in the panel, and both stay in step.

    Data goes only from this kernel to the browser showing the cell. Sharing viewpoints is turned
    off in the widget.
    """

    _esm = STATIC / "widget.js"
    _css = STATIC / "widget.css"

    height = traitlets.Int(600).tag(sync=True)
    #: Show the control panel. With it off, Python is the only way to change the scene.
    panel = traitlets.Bool(True).tag(sync=True)
    #: "auto" follows the notebook's light or dark theme (JupyterLab, VS Code), then the system's.
    theme = traitlets.Enum(["auto", "light", "dark"], default_value="auto").tag(sync=True)

    def __init__(
        self,
        dataset: str | Path | None = None,
        *,
        grids: Sequence[Grid] | None = None,
        crs: Any = None,
        view: dict | str | Path | None = None,
        **kwargs: Any,
    ) -> None:
        super().__init__(**kwargs)
        if (dataset is None) == (grids is None):
            raise ValueError("give either a dataset folder or grids")
        self._schema = _load_schema()
        self._folder = Path(dataset) if dataset is not None else None
        self._grids: list[Grid] = list(grids or [])
        self._crs = crs
        self._files = dataset_files(self._folder) if self._folder else grids_dataset(self._grids, crs)
        self._start_view = self._read_view(view) if view is not None else None
        #: The viewer's document, or None until a view has loaded the dataset.
        self.document: dict | None = None
        #: Load state reported by the viewer: "waiting", "loading", "ready", "missing" or "error".
        self.status = "waiting"
        self.error = ""
        self._handlers: list[Callable[[list[Change]], None]] = []
        self._request_ids = itertools.count(1)
        self._requests: dict[int, LayerRequest] = {}
        #: Parts received so far, by request and by the view that sent them.
        self._parts: dict[tuple[int, str], dict] = {}
        #: Layers put since the dataset, as the messages that put them; every view that loads gets them too.
        self._overlay: dict[str, tuple[dict, list[bytes]]] = {}
        self.on_msg(self._on_msg)

    # Changing the view

    def set(self, path: str | Sequence[str], value: Any) -> None:
        """Set one value, e.g. ``set("scene.verticalExaggeration", 40)`` or
        ``set(["layers", "layer_1_top", "opacity"], 0.3)``. Use a list when an id has a dot."""
        self.apply([{"path": _path(path), "value": value}])

    def apply(self, changes: list[Change]) -> None:
        """Set several values at once; they are validated together and nothing changes if one is invalid."""
        doc = self._require_document()
        trial = copy.deepcopy(doc)
        clean = []
        for c in changes:
            keys = _path(c["path"])
            _set_in(trial, keys, c["value"])
            clean.append({"path": keys, "value": copy.deepcopy(c["value"])})
        jsonschema.validate(trial, self._schema)
        self.document = trial
        self.send({"type": "changes", "changes": clean})

    @property
    def camera(self) -> dict | None:
        return self.document and copy.deepcopy(self.document["camera"])

    @camera.setter
    def camera(self, camera: dict | None) -> None:
        self.set(["camera"], camera)

    def open_view(self, view: dict | str | Path) -> None:
        """Apply a saved view (a dict, or a ``view.json`` path); ids this dataset lacks are ignored."""
        doc = self._read_view(view)
        self._require_document()
        self.send({"type": "view", "doc": doc})

    def save_view(self, path: str | Path) -> None:
        Path(path).write_text(json.dumps(self._require_document(), indent=2) + "\n")

    def on_change(self, handler: Callable[[list[Change]], None]) -> None:
        """Call ``handler(changes)`` when the view changes in the browser (panel or camera)."""
        self._handlers.append(handler)

    # Layers

    def request_layer(self, id: str, callback: Callable[[LayerRequest], None] | None = None) -> LayerRequest:
        """Ask the viewer for a layer's data: a surface as a :class:`Grid`, points (a remote
        layer's latest fetch) as :class:`Points`, lines as :class:`Lines`. Images and holes are not
        sent. The answer arrives after the current cell finishes::

            req = v.request_layer("layer_1_top")
            # next cell
            g = req.result()
        """
        self._require_document()
        request = next(self._request_ids)
        req = LayerRequest(id)
        if callback is not None:
            req.add_done_callback(callback)
        self._requests[request] = req
        self.send({"type": "get", "request": request, "id": id})
        return req

    def put_grid(self, grid: Grid) -> None:
        """Replace the surface with ``grid.id``, keeping how it is shown, or add it as a new one.
        The scene updates in place and the camera stays. The dataset's own surfaces cannot be
        replaced: give the grid another id."""
        if grid.values.size > MAX_SURFACE_NODES:
            raise ValueError(f"grid {grid.id!r} has more than {MAX_SURFACE_NODES} nodes")
        ny, nx = grid.values.shape
        values = np.ascontiguousarray(grid.elevations(), dtype="<f4")
        layer = {"id": grid.id, "label": grid.label or grid.id, "kind": "surface", "color": grid.color or self._color_for(grid.id)}
        meta = {"nx": nx, "ny": ny, "xmin": grid.xmin, "ymin": grid.ymin, "dx": grid.dx, "dy": grid.dy}
        self._put({"type": "putLayer", "layer": layer, "grid": meta}, [values.tobytes()])

    def put_points(self, points: Points) -> None:
        """Add points as a layer, or replace the layer put with the same id. ``x`` and ``y`` are in
        the scene's projected CRS and ``z`` is elevation in feet, as :meth:`request_layer` returns them."""
        _check_id(points.id)
        x, y, z = (np.asarray(a, dtype=np.float64) for a in (points.x, points.y, points.z))
        if not (x.shape == y.shape == z.shape and x.ndim == 1 and 0 < x.size <= MAX_POINTS):
            raise ValueError(f"points {points.id!r}: x, y and z must be 1-D, the same length, at most {MAX_POINTS}")
        if not (np.isfinite(x).all() and np.isfinite(y).all() and np.isfinite(z).all()):
            raise ValueError(f"points {points.id!r}: coordinates must be finite")
        # Positions go as float32 relative to an origin, so they keep their precision.
        origin = [float(x.min()), float(y.min()), 0.0]
        positions = np.stack([x - origin[0], y - origin[1], z], axis=1).astype("<f4")
        layer = {"id": points.id, "label": points.label or points.id, "kind": "points"}
        msg = {"type": "putLayer", "layer": layer, "origin": origin, "count": int(x.size)}
        self._put(msg, [positions.tobytes(), z.astype("<f4").tobytes()])

    def put_lines(self, lines: Lines, coordinates: str = "lonlat") -> None:
        """Add lines as a layer, or replace the layer put with the same id. ``coordinates`` is
        ``"lonlat"`` (WGS84 longitude, latitude; the viewer projects them) or ``"scene"`` (the
        scene's projected CRS, as :meth:`request_layer` returns them). Lines are draped on a surface
        or drawn flat, as the layer's settings say."""
        _check_id(lines.id)
        if coordinates not in ("lonlat", "scene"):
            raise ValueError('coordinates must be "lonlat" or "scene"')
        parts = [np.asarray(line, dtype=np.float64) for line in lines.lines]
        if not 0 < len(parts) <= MAX_LINES:
            raise ValueError(f"lines {lines.id!r}: give 1 to {MAX_LINES} lines")
        if any(p.ndim != 2 or p.shape[1] != 2 or p.shape[0] < 2 for p in parts):
            raise ValueError(f"lines {lines.id!r}: each line must be an (n, 2) array with n >= 2")
        xy = np.concatenate(parts)
        if len(xy) > MAX_LINE_VERTICES or not np.isfinite(xy).all():
            raise ValueError(f"lines {lines.id!r}: at most {MAX_LINE_VERTICES} finite vertices")
        layer = {"id": lines.id, "label": lines.label or lines.id, "kind": "lines"}
        msg = {"type": "putLayer", "layer": layer, "coordinates": coordinates, "counts": [len(p) for p in parts]}
        self._put(msg, [xy.astype("<f8").tobytes()])

    def remove_layer(self, id: str) -> None:
        """Take out a layer put from Python. The dataset's own layers stay; hide them with
        ``set(["layers", id, "visible"], False)``."""
        if id not in self._overlay:
            raise KeyError(f"no layer {id!r} was put from Python")
        del self._overlay[id]
        self.send({"type": "removeLayer", "id": id})

    def _put(self, msg: dict, buffers: list[bytes]) -> None:
        id = msg["layer"]["id"]
        if self.document is not None and id in self.document["remote"]:
            raise ValueError(f"{id!r} is a remote layer's id")
        if self.document is not None and id in self.document["layers"] and id not in self._overlay:
            raise ValueError(f"{id!r} is one of the dataset's layers: put it under another id and hide the original")
        self._overlay.pop(id, None)
        self._overlay[id] = (msg, buffers)
        self.send(msg, buffers=buffers)

    def _color_for(self, id: str) -> str:
        from .grids import PALETTE

        layers = self.document["layers"] if self.document else {}
        known = [k for k, s in layers.items() if s.get("kind") == "surface"]
        index = known.index(id) if id in known else len(known)
        return PALETTE[index % len(PALETTE)]

    # Messages from the browser. Anything in them is checked before use, and none names a file.

    def _on_msg(self, _widget: Any, msg: Any, _buffers: list) -> None:
        if not isinstance(msg, dict):
            return
        kind = msg.get("type")
        if kind == "ready":
            if msg.get("protocol") != PROTOCOL_VERSION:
                self.status, self.error = "error", f"widget protocol {msg.get('protocol')!r}, expected {PROTOCOL_VERSION}: rebuild the widget"
                return
            self._send_files()
            for msg_, buffers in self._overlay.values():
                self.send(msg_, buffers=buffers)
        elif kind == "layer":
            self._receive_layer(msg, _buffers)
        elif kind == "snapshot":
            doc = self._checked(msg.get("doc"))
            if doc is not None:
                self.document = doc
        elif kind == "changes":
            self._receive_changes(msg.get("changes"))
        elif kind == "status":
            self.status = str(msg.get("phase", ""))[:32]
            self.error = str(msg.get("error", ""))[:2000]
        elif kind == "error":
            log.warning("zmap viewer: %s", str(msg.get("message", ""))[:2000])

    def _receive_changes(self, changes: Any) -> None:
        if self.document is None or not isinstance(changes, list):
            return
        trial = copy.deepcopy(self.document)
        clean: list[Change] = []
        try:
            for c in changes:
                keys = _path(c["path"])
                _set_in(trial, keys, c["value"])
                clean.append({"path": keys, "value": copy.deepcopy(c["value"])})
        except (KeyError, TypeError, ValueError) as err:
            log.warning("zmap viewer: ignored changes: %s", err)
            return
        if self._checked(trial) is None:
            # Out of step with the browser: give it ours again.
            self.send({"type": "view", "doc": self.document})
            return
        self.document = trial
        # Other views of this widget follow; the sender finds nothing to change.
        self.send({"type": "changes", "changes": clean})
        for handler in self._handlers:
            try:
                handler(copy.deepcopy(clean))
            except Exception:
                log.exception("zmap viewer: on_change handler failed")

    def _receive_layer(self, msg: dict, buffers: list) -> None:
        request, view = msg.get("request"), msg.get("view")
        if not isinstance(request, int) or request not in self._requests or not isinstance(view, str):
            return
        req = self._requests[request]
        if "error" in msg:
            self._resolve(request, None, str(msg["error"])[:500])
            return
        part, parts = msg.get("part"), msg.get("parts")
        if not (isinstance(part, int) and isinstance(parts, int) and 0 <= part < parts <= MAX_PARTS):
            return self._resolve(request, None, "the viewer sent an invalid layer")
        if len(buffers) != 1 or len(buffers[0]) > MAX_PART_BYTES:
            return self._resolve(request, None, "the viewer sent an invalid layer")
        key = (request, view[:32])
        meta = {k: v for k, v in msg.items() if k not in ("part", "view")}
        entry = self._parts.setdefault(key, {"meta": meta, "chunks": {}})
        if entry["meta"] != meta:
            return self._resolve(request, None, "the viewer sent an invalid layer")
        entry["chunks"][part] = bytes(buffers[0])
        if len(entry["chunks"]) < parts:
            return
        data = b"".join(entry["chunks"][i] for i in range(parts))
        try:
            value = self._decode_layer(req.id, meta, data)
        except (KeyError, TypeError, ValueError) as err:
            return self._resolve(request, None, f"the viewer sent an invalid layer: {err}")
        self._resolve(request, value)

    def _resolve(self, request: int, value: Grid | Points | Lines | None, error: str = "") -> None:
        req = self._requests.pop(request)
        for key in [k for k in self._parts if k[0] == request]:
            del self._parts[key]
        req._finish(value, error)

    @staticmethod
    def _decode_layer(id: str, meta: dict, data: bytes) -> Grid | Points | Lines:
        if meta.get("id") != id:
            raise ValueError("not the layer asked for")
        label = str(meta.get("label", id))[:200]
        if meta.get("kind") == "lines":
            if meta.get("dtype") != "float64":
                raise ValueError("lines must be float64")
            counts = meta["counts"]
            xy = np.frombuffer(data, dtype="<f8")
            if not (isinstance(counts, list) and all(isinstance(c, int) and c >= 2 for c in counts) and 2 * sum(counts) == xy.size):
                raise ValueError("line counts do not match the coordinates")
            ends = np.cumsum([0, *counts])
            pairs = xy.reshape(-1, 2)
            return Lines(id, [pairs[a:b].copy() for a, b in zip(ends[:-1], ends[1:])], label=label)
        if meta.get("dtype") != "float32":
            raise ValueError("expected float32 values")
        array = np.frombuffer(data, dtype="<f4").astype(np.float64)
        if meta.get("kind") == "surface":
            g = meta["grid"]
            nx, ny = g["nx"], g["ny"]
            if not (isinstance(nx, int) and isinstance(ny, int) and nx >= 2 and ny >= 2 and nx * ny == array.size):
                raise ValueError("grid size does not match its values")
            color = meta.get("color")
            return Grid(
                id,
                array.reshape(ny, nx),
                xmin=g["xmin"],
                ymin=g["ymin"],
                dx=g["dx"],
                dy=g["dy"],
                label=label,
                color=color if isinstance(color, str) and _HEX.match(color) else None,
            )
        if meta.get("kind") == "points":
            origin = [float(v) for v in meta["origin"]]
            if len(origin) != 3 or not all(np.isfinite(origin)) or array.size % 3:
                raise ValueError("invalid points")
            xyz = array.reshape(-1, 3) + origin
            attribution = str(meta.get("attribution", ""))[:500]
            return Points(id, label, attribution, xyz[:, 0].copy(), xyz[:, 1].copy(), xyz[:, 2].copy())
        raise ValueError("unknown kind")

    def _checked(self, doc: Any) -> dict | None:
        try:
            if len(json.dumps(doc)) > MAX_DOCUMENT_BYTES:
                raise ValueError("document over 1 MB")
            jsonschema.validate(doc, self._schema)
        except (ValueError, TypeError, jsonschema.ValidationError) as err:
            log.warning("zmap viewer: ignored an invalid document: %s", str(err)[:500])
            return None
        return doc

    def _send_files(self) -> None:
        # A view shown later, or a reload, starts from the current document.
        view = self.document if self.document is not None else self._start_view
        names = [name for name, _ in self._files]
        self.send({"type": "files", "names": names, "view": view}, buffers=[data for _, data in self._files])

    def _read_view(self, view: dict | str | Path) -> dict:
        if isinstance(view, (str, Path)):
            path = Path(view)
            if path.stat().st_size > MAX_DOCUMENT_BYTES:
                raise ValueError(f"{path}: larger than the 1 MB limit for a saved view")
            view = json.loads(path.read_text())
        view = _with_point_coloring(view)
        jsonschema.validate(view, self._schema)
        return copy.deepcopy(view)

    def _require_document(self) -> dict:
        if self.document is None:
            raise RuntimeError("the viewer has not loaded yet: display it first (put it last in a cell)")
        return self.document
