"""Surfaces from NumPy arrays, written as ZMAP grids so the viewer reads them like a dataset folder."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Literal

import numpy as np

PALETTE = ["#4e79a7", "#76b7b2", "#59a14f", "#edc948", "#f28e2b", "#e15759", "#b07aa1", "#9c755f"]

_ID = re.compile(r"^[a-z0-9_]+$")
_HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
_NULL_TEXT = "0.1000000E+31"
_FIELD_WIDTH = 15
_PER_LINE = 5


@dataclass
class Grid:
    """A surface on a regular grid in the projected coordinates of the viewer's CRS.

    ``values`` is a 2-D array indexed ``[row, column]``, rows along y and columns along x, with
    NaN for empty nodes. With ``origin="lower"`` (the default, as in matplotlib) row 0 is at
    ``ymin``; with ``"upper"`` it is at the top. ``xmin``/``ymin`` are the first node and
    ``dx``/``dy`` the node spacing, in the CRS's linear unit.

    The viewer treats values as elevations in feet, positive up. Pass ``positive="down"`` for
    depths, which are negated.
    """

    id: str
    values: np.ndarray
    xmin: float
    ymin: float
    dx: float
    dy: float
    label: str | None = None
    color: str | None = None
    origin: Literal["lower", "upper"] = "lower"
    positive: Literal["up", "down"] = "up"
    z_order: float | None = field(default=None)

    def __post_init__(self) -> None:
        if not _ID.match(self.id):
            raise ValueError(f"grid id {self.id!r}: use lowercase letters, digits and underscores")
        if self.color is not None and not _HEX.match(self.color):
            raise ValueError(f"grid {self.id!r}: color must be #rrggbb, got {self.color!r}")
        values = np.asarray(self.values, dtype=np.float64)
        if values.ndim != 2 or min(values.shape) < 2:
            raise ValueError(f"grid {self.id!r}: values must be 2-D with at least 2 rows and 2 columns")
        if not all(np.isfinite(v) for v in (self.xmin, self.ymin)):
            raise ValueError(f"grid {self.id!r}: xmin and ymin must be finite")
        if not (np.isfinite(self.dx) and np.isfinite(self.dy) and self.dx > 0 and self.dy > 0):
            raise ValueError(f"grid {self.id!r}: dx and dy must be positive")
        if not np.isfinite(values).any():
            raise ValueError(f"grid {self.id!r}: every value is empty")
        if self.origin not in ("lower", "upper") or self.positive not in ("up", "down"):
            raise ValueError(f"grid {self.id!r}: origin is 'lower' or 'upper', positive is 'up' or 'down'")
        self.values = values
        self.xmin, self.ymin, self.dx, self.dy = (float(v) for v in (self.xmin, self.ymin, self.dx, self.dy))

    @classmethod
    def from_coords(cls, id: str, values: np.ndarray, x: np.ndarray, y: np.ndarray, **kwargs) -> "Grid":
        """A grid from evenly spaced 1-D node coordinates, ``x`` along columns and ``y`` along rows."""
        x = np.asarray(x, dtype=np.float64)
        y = np.asarray(y, dtype=np.float64)
        for name, c in (("x", x), ("y", y)):
            steps = np.diff(c)
            if c.ndim != 1 or len(c) < 2 or not np.allclose(steps, steps[0], rtol=1e-6) or steps[0] == 0:
                raise ValueError(f"grid {id!r}: {name} must be evenly spaced 1-D coordinates")
        values = np.asarray(values, dtype=np.float64)
        if values.shape != (len(y), len(x)):
            raise ValueError(f"grid {id!r}: values have shape {values.shape}, coordinates give {(len(y), len(x))}")
        # Coordinates may run either way; the grid is stored ascending.
        if x[1] < x[0]:
            x, values = x[::-1], values[:, ::-1]
        if y[1] < y[0]:
            y, values = y[::-1], values[::-1, :]
        return cls(id, values, xmin=x[0], ymin=y[0], dx=x[1] - x[0], dy=y[1] - y[0], origin="lower", **kwargs)

    def elevations(self) -> np.ndarray:
        """Elevations with row 0 at ymin."""
        z = self.values if self.origin == "lower" else self.values[::-1, :]
        return -z if self.positive == "down" else z

    def to_zmap(self) -> str:
        z = self.elevations()
        ny, nx = z.shape
        xmax = self.xmin + self.dx * (nx - 1)
        ymax = self.ymin + self.dy * (ny - 1)
        lines = [
            "!",
            f"! {self.id}: written by zmap_viewer from an array",
            "!",
            f"@{self.id}, GRID, {_PER_LINE}",
            f"        {_FIELD_WIDTH}, {_NULL_TEXT},    , 4, 1",
            f"        {ny}, {nx}, {self.xmin!r}, {float(xmax)!r}, {self.ymin!r}, {float(ymax)!r}",
            "        0.0, 0.0, 0.0",
            "@",
        ]
        # ZMAP order: column by column from xmin, each column from ymax down to ymin.
        column_major = z[::-1, :].T.ravel()
        tokens = [_NULL_TEXT if not np.isfinite(v) else f"{v:.4f}" for v in column_major]
        for t in range(0, len(tokens), _PER_LINE):
            lines.append("".join(s.rjust(_FIELD_WIDTH) for s in tokens[t : t + _PER_LINE]))
        return "\n".join(lines) + "\n"


def grids_dataset(grids: list[Grid], crs: str) -> list[tuple[str, bytes]]:
    """The files of a dataset folder holding ``grids``: ``layout.json``, the ``.prj`` and the grids.

    ``crs`` is the projection as WKT (the text of a ``.prj`` file), or anything with a
    ``to_wkt()`` method, such as a ``pyproj.CRS``.
    """
    import json

    if not grids:
        raise ValueError("no grids")
    ids = [g.id for g in grids]
    if len(set(ids)) != len(ids):
        raise ValueError(f"grid ids must be unique, got {ids}")
    wkt = crs.to_wkt() if hasattr(crs, "to_wkt") else crs
    if not isinstance(wkt, str) or "[" not in wkt:
        raise ValueError("crs must be WKT text (as in a .prj file) or have a to_wkt() method")
    surfaces = []
    for i, g in enumerate(grids):
        s = {"id": g.id, "label": g.label or g.id, "file": f"{g.id}.zmap", "color": g.color or PALETTE[i % len(PALETTE)]}
        if g.z_order is not None:
            s["z-order"] = g.z_order
        surfaces.append(s)
    layout = {"gridDir": "grids", "prjPath": "projection.prj", "surfaces": surfaces}
    files = [("layout.json", json.dumps(layout, indent=2).encode()), ("projection.prj", wkt.encode())]
    files += [(f"grids/{g.id}.zmap", g.to_zmap().encode()) for g in grids]
    return files
