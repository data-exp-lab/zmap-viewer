"""The scene's layers, for scripts run in the viewer's Python panel.

    surfaces()          -> [(id, label)] of the surfaces in the scene
    remote_layers()     -> ids of remote layers (such as the DEM) that have been fetched
    get(id)             -> Surface: values[row, col] (float32, row 0 at ymin, NaN when empty) and its grid
    points(id)          -> Points: a remote layer's last fetch, x and y in the scene's CRS, z in feet
    put(id, values, like=surface, label=..., color=...)   add a surface, or replace one put here
    remove(id)          take out a surface put here (hide the dataset's own in the panel)

Values are copied once into Python by get() and once out by put(); nothing else is duplicated.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

import _zmap_bridge as _bridge

__all__ = ["Points", "Surface", "get", "points", "put", "remote_layers", "remove", "surfaces"]


@dataclass
class Surface:
    id: str
    label: str
    color: str
    values: np.ndarray
    xmin: float
    ymin: float
    dx: float
    dy: float

    @property
    def shape(self) -> tuple[int, int]:
        return self.values.shape

    @property
    def x(self) -> np.ndarray:
        """Node x coordinates, along columns."""
        return self.xmin + self.dx * np.arange(self.values.shape[1])

    @property
    def y(self) -> np.ndarray:
        """Node y coordinates, along rows from ymin."""
        return self.ymin + self.dy * np.arange(self.values.shape[0])


@dataclass
class Points:
    id: str
    label: str
    attribution: str
    x: np.ndarray
    y: np.ndarray
    z: np.ndarray

    def __len__(self) -> int:
        return len(self.z)


def surfaces() -> list[tuple[str, str]]:
    return [(s.id, s.label) for s in _bridge.surfaces()]


def remote_layers() -> list[str]:
    return list(_bridge.remote_layers())


def get(id: str) -> Surface:
    d = _bridge.get(id)
    if d is None or d.kind != "surface":
        raise KeyError(f"no surface {id!r}; surfaces() lists them")
    values = np.empty((d.ny, d.nx), dtype=np.float32)
    d.values.assign_to(values)
    return Surface(d.id, d.label, d.color, values, d.xmin, d.ymin, d.dx, d.dy)


def points(id: str) -> Points:
    d = _bridge.get(id)
    if d is None or d.kind != "points":
        raise KeyError(f"no fetched remote layer {id!r}; fetch it in the panel first (remote_layers() lists fetched ones)")
    xyz = np.empty((d.positions.length // 3, 3), dtype=np.float32)
    d.positions.assign_to(xyz)
    xyz = xyz.astype(np.float64) + np.array(d.origin.to_py())
    return Points(d.id, d.label, d.attribution, xyz[:, 0].copy(), xyz[:, 1].copy(), xyz[:, 2].copy())


def put(
    id: str,
    values: np.ndarray,
    like: Surface | None = None,
    *,
    label: str | None = None,
    color: str | None = None,
    xmin: float | None = None,
    ymin: float | None = None,
    dx: float | None = None,
    dy: float | None = None,
) -> None:
    """Add the surface ``id``, or replace one put here (keeping how it is shown and the camera).
    The dataset's own surfaces cannot be replaced: use another id. The grid comes from ``like``, or
    from xmin, ymin, dx and dy; values are [row, col] with row 0 at ymin."""
    values = np.ascontiguousarray(values, dtype=np.float32)
    if values.ndim != 2:
        raise ValueError("values must be 2-D: [row, col]")
    if like is not None:
        if values.shape != like.shape:
            raise ValueError(f"values have shape {values.shape}, {like.id!r} has {like.shape}")
        xmin, ymin, dx, dy = like.xmin, like.ymin, like.dx, like.dy
    if None in (xmin, ymin, dx, dy):
        raise ValueError("give like=, or xmin, ymin, dx and dy")
    ny, nx = values.shape
    _bridge.put(id, label, color, nx, ny, float(xmin), float(ymin), float(dx), float(dy), values)


def remove(id: str) -> None:
    _bridge.remove(id)
