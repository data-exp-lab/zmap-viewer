"""The scene's layers, for scripts run in the viewer's Python panel.

    surfaces()          -> [(id, label)] of the surfaces in the scene
    remote_layers()     -> ids of remote layers (such as the DEM) that have been fetched
    get(id)             -> Surface: values[row, col] (float32, row 0 at ymin, NaN when empty) and its grid
    points(id)          -> Points: a remote layer's last fetch, x and y in the scene's CRS, z in feet
    put(id, values, like=surface, label=..., color=...)   add a surface, or replace one put here
    remove(id)          take out a surface put here (hide the dataset's own in the panel)
    tables()            -> [(name, label, rows)] of every table: the same ones SQL sees
    table(name)         -> Table: its columns as numpy arrays (numbers float64 with NaN, text as objects with None)
    layers()            -> [(id, kind, label)] of every layer
    data(id)            -> any layer: a Surface, Points (with channels), Holes (its set's tables), or a Table (lines)
    put_table(id, t, label=...)                       add a table (a Table, a dict of arrays or a DataFrame)
    put_points(id, t, crs=None, label=...)            points from a table's x, y (or lon, lat) and z columns
    put_holes(id, t, schema=None, crs=None, label=...)  holes from a table, read as hole CSVs are
                        (put_* again with the same id replaces; remove(id) takes it out)

In a Python modifier, each input is a Table variable of its name, and the script sets ``result``
to a Table, a dict of arrays or a DataFrame.

In a chart, the script sets ``chart`` to an Altair chart or a matplotlib figure (or draws with
pyplot and leaves ``chart`` unset).

Values are copied once into Python by get() and once out by put(); nothing else is duplicated.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

import _zmap_bridge as _bridge

__all__ = [
    "Holes",
    "Points",
    "Surface",
    "Table",
    "data",
    "get",
    "layers",
    "points",
    "put",
    "put_holes",
    "put_points",
    "put_table",
    "remote_layers",
    "remove",
    "surfaces",
    "table",
    "tables",
]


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
    channels: dict[str, np.ndarray] = field(default_factory=dict)

    def __len__(self) -> int:
        return len(self.z)


@dataclass
class Table:
    name: str
    columns: dict[str, np.ndarray]

    def __len__(self) -> int:
        return len(next(iter(self.columns.values()))) if self.columns else 0

    def __getitem__(self, column: str) -> np.ndarray:
        return self.columns[column]

    def to_pandas(self):
        """As a pandas DataFrame (pandas loads on first use)."""
        import pandas as pd

        return pd.DataFrame(self.columns)


@dataclass
class Holes:
    """A hole set's tables: a row per hole, per interval and per sampled depth (None when it has none).

    Intervals also have the elevations of their ends (``z_from``, ``z_to``) and samples their
    elevation (``z``), and both the scene ``x`` and ``y`` at the top of the interval or at the
    sample, along the hole's path. A property already so named keeps the name, and these take
    a suffix (``x_2``).
    """

    id: str
    label: str
    header: Table
    lithology: Table | None
    samples: Table | None


def _columns_in(rows: int, columns) -> dict[str, np.ndarray]:
    out: dict[str, np.ndarray] = {}
    for c in columns:
        if c.type == "number":
            values = np.empty(rows, dtype=np.float64)
            c.values.assign_to(values)
        else:
            codes = np.empty(rows, dtype=np.int32)
            c.codes.assign_to(codes)
            categories = np.array(list(c.categories.to_py()) + [None], dtype=object)
            values = categories[np.where(codes < 0, len(categories) - 1, codes)]
        out[c.name] = values
    return out


def _table_in(name: str, d) -> Table:
    return Table(name, _columns_in(d.rows, d.columns))


def _missing(v) -> bool:
    return v is None or (isinstance(v, float) and v != v)


def _table_out(t) -> list[tuple]:
    """A Table, a dict of arrays or a DataFrame as columns for the viewer: (name, "number", float64)
    or (name, "category", int32 codes, names), all of one length."""
    if isinstance(t, Table):
        items = list(t.columns.items())
    elif isinstance(t, dict):
        items = list(t.items())
    elif hasattr(t, "columns") and hasattr(t, "__getitem__"):
        items = [(str(c), t[c].to_numpy() if hasattr(t[c], "to_numpy") else t[c]) for c in t.columns]
    else:
        raise TypeError(f"a table is a Table, a dict of arrays or a DataFrame, not {type(t).__name__}")
    if not items:
        raise ValueError("the table has no columns")
    out: list[tuple] = []
    rows = None
    for name, values in items:
        a = np.asarray(values)
        # A list of text with NaN or None for missing values would become the text "nan" or "None".
        if not isinstance(values, np.ndarray) and a.dtype.kind not in "biuf":
            a = np.asarray(values, dtype=object)
        if a.ndim != 1:
            raise ValueError(f"column {name!r} is not 1-D")
        if rows is None:
            rows = len(a)
        elif len(a) != rows:
            raise ValueError(f"column {name!r} has {len(a)} rows, not {rows}")
        if a.dtype.kind in "biuf":
            out.append((str(name), "number", np.ascontiguousarray(a, dtype=np.float64)))
        else:
            names: dict[str, int] = {}
            codes = np.empty(len(a), dtype=np.int32)
            for k, v in enumerate(a.tolist()):
                codes[k] = -1 if _missing(v) else names.setdefault(str(v), len(names))
            out.append((str(name), "category", codes, list(names)))
    return out


def tables() -> list[tuple[str, str, int]]:
    return [(t.name, t.label, t.rows) for t in _bridge.tables()]


def table(name: str) -> Table:
    d = _bridge.table(name)
    if d is None:
        raise KeyError(f"no table {name!r}; tables() lists them")
    return _table_in(d.name, d)


def layers() -> list[tuple[str, str, str]]:
    return [(l.id, l.kind, l.label) for l in _bridge.layers()]


def data(id: str) -> Surface | Points | Holes | Table:
    """Any layer's data, by its id (a hole set by its id or any of its holes')."""
    d = _bridge.get(id)
    if d is not None and d.kind == "surface":
        return get(id)
    if d is not None and d.kind == "points":
        p = points(id)
        p.channels = _columns_in(len(p), d.channels)
        return p
    found = _bridge.layer_tables(id)
    if found is None:
        raise KeyError(f"no layer {id!r} with data; layers() lists them (a layer loads when it is first shown)")
    named = {t.role: table(t.name) for t in found.tables}
    if found.kind == "hole":
        return Holes(found.id, found.label, named["header"], named.get("lithology"), named.get("samples"))
    return named["table"]


def _put(id: str, kind: str, t, label: str | None, schema: str | None, crs: str | None) -> str:
    return _bridge.put_from_table(id, label or id, kind, schema, crs, _table_out(t))


def put_table(id: str, t, *, label: str | None = None) -> str:
    """Add the table ``id`` (or replace one put here): SQL, Python and modifiers see it."""
    return _put(id, "table", t, label, None, None)


def put_points(id: str, t, *, crs: str | None = None, label: str | None = None) -> str:
    """Points from a table's x, y (scene coordinates, or in ``crs``) or lon, lat, and z (feet) columns;
    the other columns are channels to color by."""
    return _put(id, "points", t, label, None, crs)


def put_holes(id: str, t, *, schema: str | None = None, crs: str | None = None, label: str | None = None) -> str:
    """Holes from a table, its columns read as hole CSVs are (by name, or by the hole ``schema``'s);
    x and y in ``crs`` (or the schema's)."""
    return _put(id, "holes", t, label, schema, crs)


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
    """Take out what was put here with this id (a surface, table, points or holes)."""
    _bridge.remove(id)


def _chart_out(chart) -> tuple[str, str]:
    """A chart script's chart, as ("vega-lite", JSON) or ("svg", text)."""
    import sys

    if chart is None and "matplotlib.pyplot" in sys.modules:
        plt = sys.modules["matplotlib.pyplot"]
        if plt.get_fignums():
            chart = plt.gcf()
    if chart is None:
        raise ValueError("The script must set chart: an Altair chart or a matplotlib figure.")
    if type(chart).__module__.split(".")[0] == "altair":
        import json

        import altair as alt

        # Charts are drawn here, from the data in the spec: no row limit, as for a file.
        with alt.data_transformers.enable("default", max_rows=None):
            return "vega-lite", json.dumps(chart.to_dict())
    figure = chart if hasattr(chart, "savefig") else getattr(chart, "figure", None)
    if figure is None or not hasattr(figure, "savefig"):
        raise TypeError(f"chart is a {type(chart).__name__}, not an Altair chart or a matplotlib figure.")
    import io

    out = io.StringIO()
    figure.savefig(out, format="svg", bbox_inches="tight")
    if "matplotlib.pyplot" in sys.modules:
        sys.modules["matplotlib.pyplot"].close("all")
    return "svg", out.getvalue()
