"""Which files of a dataset folder the viewer needs, following the viewer's layout rules (see the README)."""

from __future__ import annotations

import json
import posixpath
from pathlib import Path

LAYOUT_FILE = "layout.json"


def _relative(root: Path, rel: str) -> str:
    """``rel`` normalized, refusing paths that leave ``root`` (``..``, absolute paths, links out)."""
    norm = posixpath.normpath(rel)
    if norm.startswith("/") or norm == ".." or norm.startswith("../") or not (root / norm).resolve().is_relative_to(root):
        raise ValueError(f"{rel!r} is outside the dataset folder")
    return norm


def _visible_files(root: Path, directory: str) -> list[str]:
    """Files directly in ``directory`` (relative to ``root``), not hidden, not linking outside ``root``."""
    found = []
    for p in sorted((root / directory).iterdir()):
        if p.name.startswith(".") or not p.is_file() or not p.resolve().is_relative_to(root):
            continue
        found.append(p.name if directory == "." else f"{directory}/{p.name}")
    return found


def _listed_files(root: Path, layout: dict) -> list[str]:
    """The image files, hole tables and data files the layout names, as the viewer's ``datasetFiles`` lists them."""
    images = layout.get("images") if isinstance(layout.get("images"), list) else []
    files = [im.get("file") for im in images if isinstance(im, dict)]
    for key in ("holes", "data"):
        entries = layout.get(key) if isinstance(layout.get(key), list) else []
        files += [f for e in entries if isinstance(e, dict) and isinstance(e.get("files"), list) for f in e["files"]]
    return [_relative(root, f) for f in files if isinstance(f, str)]


def dataset_files(directory: str | Path) -> list[tuple[str, bytes]]:
    """The files to send for a dataset folder, as (path relative to the folder, contents).

    With a ``layout.json``: it, its ``.prj`` if it names one, the grids it lists (or every file
    directly in ``gridDir`` when it has no ``surfaces``), and the files of its images, hole sets and
    data. Without one: the files at the top level. Only files inside the folder are ever read, and
    the viewer cannot ask for others.
    """
    root = Path(directory).resolve()
    if not root.is_dir():
        raise FileNotFoundError(f"{directory}: not a folder")
    if not (root / LAYOUT_FILE).is_file():
        names = _visible_files(root, ".")
    else:
        layout = json.loads((root / LAYOUT_FILE).read_text())
        if not isinstance(layout, dict):
            raise ValueError(f"{root / LAYOUT_FILE}: not a layout")
        surfaces, grid_dir, prj = layout.get("surfaces"), layout.get("gridDir"), layout.get("prjPath")
        if not isinstance(prj, str) and not (prj is None and isinstance(layout.get("crs"), str)):
            raise ValueError(f"{root / LAYOUT_FILE}: needs prjPath or crs")
        # Only a coordinate system, nothing listed: an empty scene.
        empty = grid_dir is None and not surfaces and not any(layout.get(k) for k in ("images", "data", "holes"))
        if not isinstance(grid_dir, str) and not (grid_dir is None and surfaces == []) and not empty:
            raise ValueError(f"{root / LAYOUT_FILE}: needs gridDir")
        if grid_dir is not None:
            grid_dir = _relative(root, grid_dir)
        if surfaces == [] or empty:
            grids = []
        elif isinstance(surfaces, list):
            grids = [
                _relative(root, posixpath.join(grid_dir, s["file"]))
                for s in surfaces
                if isinstance(s, dict) and isinstance(s.get("file"), str)
            ]
        else:
            grids = _visible_files(root, grid_dir)
        prjs = [] if prj is None else [_relative(root, prj)]
        names = [LAYOUT_FILE, *prjs, *grids, *_listed_files(root, layout)]
    unique = list(dict.fromkeys(names))
    return [(name, (root / name).read_bytes()) for name in unique]
