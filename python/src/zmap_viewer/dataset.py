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
    """The image files and hole tables the layout names, as the viewer's ``datasetFiles`` lists them."""
    images = layout.get("images") if isinstance(layout.get("images"), list) else []
    holes = layout.get("holes") if isinstance(layout.get("holes"), list) else []
    files = [im.get("file") for im in images if isinstance(im, dict)]
    files += [f for h in holes if isinstance(h, dict) and isinstance(h.get("files"), list) for f in h["files"]]
    return [_relative(root, f) for f in files if isinstance(f, str)]


def dataset_files(directory: str | Path) -> list[tuple[str, bytes]]:
    """The files to send for a dataset folder, as (path relative to the folder, contents).

    With a ``layout.json``: it, its ``.prj``, the grids it lists (or every file directly in
    ``gridDir`` when it lists none), and the files of its images and hole sets. Without one: the files at the top level. Only files inside the
    folder are ever read, and the viewer cannot ask for others.
    """
    root = Path(directory).resolve()
    if not root.is_dir():
        raise FileNotFoundError(f"{directory}: not a folder")
    if not (root / LAYOUT_FILE).is_file():
        names = _visible_files(root, ".")
    else:
        layout = json.loads((root / LAYOUT_FILE).read_text())
        if not isinstance(layout, dict) or not isinstance(layout.get("gridDir"), str) or not isinstance(layout.get("prjPath"), str):
            raise ValueError(f"{root / LAYOUT_FILE}: needs gridDir and prjPath")
        grid_dir = _relative(root, layout["gridDir"])
        surfaces = layout.get("surfaces")
        if isinstance(surfaces, list):
            grids = [
                _relative(root, posixpath.join(grid_dir, s["file"]))
                for s in surfaces
                if isinstance(s, dict) and isinstance(s.get("file"), str)
            ]
        else:
            grids = _visible_files(root, grid_dir)
        names = [LAYOUT_FILE, _relative(root, layout["prjPath"]), *grids, *_listed_files(root, layout)]
    unique = list(dict.fromkeys(names))
    return [(name, (root / name).read_bytes()) for name in unique]
