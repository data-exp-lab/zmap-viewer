"""The notebook widget: the viewer running in the output cell, with its document mirrored in Python."""

from __future__ import annotations

import copy
import json
import logging
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

import anywidget
import jsonschema
import traitlets

from .dataset import dataset_files
from .grids import Grid, grids_dataset

STATIC = Path(__file__).parent / "static"
PROTOCOL_VERSION = 1
#: Largest document accepted from the browser, as JSON, matching the viewer's limit for saved views.
MAX_DOCUMENT_BYTES = 1_000_000

log = logging.getLogger(__name__)

Change = dict[str, Any]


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


def _set_in(doc: dict, keys: list[str], value: Any) -> None:
    node = doc
    for k in keys[:-1]:
        if not isinstance(node, dict) or k not in node:
            raise KeyError(f"no such key: {'.'.join(keys)}")
        node = node[k]
    if not isinstance(node, dict):
        raise KeyError(f"no such key: {'.'.join(keys)}")
    node[keys[-1]] = copy.deepcopy(value)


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
        self.on_msg(self._on_msg)

    # Changing the view

    def set(self, path: str | Sequence[str], value: Any) -> None:
        """Set one value, e.g. ``set("scene.verticalExaggeration", 40)`` or
        ``set(["surfaces", "layer_1_top", "opacity"], 0.3)``. Use a list when an id has a dot."""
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

    def add_grid(self, grid: Grid) -> None:
        """Add a surface. The scene reloads with it and keeps the current view."""
        if self._folder is not None:
            raise NotImplementedError("grids can be added only to a viewer made from grids")
        if any(g.id == grid.id for g in self._grids):
            raise ValueError(f"there is already a grid {grid.id!r}")
        files = grids_dataset([*self._grids, grid], self._crs)
        self._grids.append(grid)
        self._files = files
        self._send_files()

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
        jsonschema.validate(view, self._schema)
        return copy.deepcopy(view)

    def _require_document(self) -> dict:
        if self.document is None:
            raise RuntimeError("the viewer has not loaded yet: display it first (put it last in a cell)")
        return self.document
