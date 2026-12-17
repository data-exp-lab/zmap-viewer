import json
from pathlib import Path

import numpy as np
import pytest

from zmap_viewer import Grid
from zmap_viewer.grids import grids_dataset

FIXTURE = Path(__file__).parents[2] / "src" / "data" / "__fixtures__" / "from-python.zmap"


def read_zmap(text):
    """Values as the viewer reads them (src/data/zmap.ts): row 0 at ymin, NaN for nulls."""
    lines = [l for l in text.splitlines() if l.strip() and not l.startswith("!")]
    ny, nx = (int(float(v)) for v in lines[2].split(",")[:2])
    tokens = " ".join(lines[5:]).split()
    z = np.full((ny, nx), np.nan)
    for c, tok in enumerate(tokens):
        v = float(tok)
        z[ny - 1 - c % ny, c // ny] = np.nan if abs(v - 1e30) < 1e24 else v
    return z


def sample():
    z = np.arange(12, dtype=float).reshape(3, 4)  # 3 rows along y, 4 columns along x
    z[2, 3] = np.nan
    return z


def test_writes_rows_from_ymin_and_empty_nodes():
    g = Grid("demo", sample(), xmin=1000, ymin=2000, dx=10, dy=20)
    np.testing.assert_array_equal(read_zmap(g.to_zmap()), sample())
    header = g.to_zmap().splitlines()[5]
    assert [float(v) for v in header.split(",")] == [3, 4, 1000, 1030, 2000, 2040]


def test_matches_the_fixture_the_viewer_parses():
    # src/data/zmap.test.ts parses this file and checks the same values.
    g = Grid("from_python", sample(), xmin=1000, ymin=2000, dx=10, dy=20)
    assert g.to_zmap() == FIXTURE.read_text()


def test_upper_origin_and_depths():
    z = sample()
    g = Grid("d", z[::-1], xmin=0, ymin=0, dx=1, dy=1, origin="upper", positive="down")
    np.testing.assert_array_equal(read_zmap(g.to_zmap()), -z)


def test_numpy_coordinates_write_plain_numbers():
    g = Grid("n", sample(), xmin=np.float64(0.5), ymin=np.int64(2), dx=np.float32(1), dy=1)
    assert g.to_zmap().splitlines()[5].split(",")[2:] == [" 0.5", " 3.5", " 2.0", " 4.0"]


def test_from_coords_accepts_descending_coordinates():
    z = sample()
    g = Grid.from_coords("c", z[::-1, ::-1], x=[30, 20, 10, 0], y=[200, 100, 0])
    assert (g.xmin, g.ymin, g.dx, g.dy) == (0, 0, 10, 100)
    np.testing.assert_array_equal(read_zmap(g.to_zmap()), z)
    with pytest.raises(ValueError, match="evenly spaced"):
        Grid.from_coords("c", z, x=[0, 1, 3, 4], y=[0, 1, 2])
    with pytest.raises(ValueError, match="shape"):
        Grid.from_coords("c", z, x=[0, 1, 2], y=[0, 1, 2])


@pytest.mark.parametrize(
    "kwargs, message",
    [
        ({"id": "Bad-Id"}, "lowercase"),
        ({"color": "red"}, "#rrggbb"),
        ({"values": np.zeros(5)}, "2-D"),
        ({"dx": 0}, "positive"),
        ({"values": np.full((2, 2), np.nan)}, "empty"),
    ],
)
def test_rejects_bad_grids(kwargs, message):
    args = {"id": "g", "values": np.zeros((2, 2)), "xmin": 0, "ymin": 0, "dx": 1, "dy": 1, **kwargs}
    with pytest.raises(ValueError, match=message):
        Grid(**args)


def test_dataset_files(crs_wkt):
    a = Grid("a", sample(), xmin=0, ymin=0, dx=1, dy=1, label="A", z_order=2)
    b = Grid("b", sample(), xmin=0, ymin=0, dx=1, dy=1, color="#123456")
    files = dict(grids_dataset([a, b], crs_wkt))
    assert sorted(files) == ["grids/a.zmap", "grids/b.zmap", "layout.json", "projection.prj"]
    layout = json.loads(files["layout.json"])
    assert layout["surfaces"][0] == {"id": "a", "label": "A", "file": "a.zmap", "color": "#4e79a7", "z-order": 2}
    assert layout["surfaces"][1]["color"] == "#123456"
    assert files["projection.prj"].decode() == crs_wkt
    with pytest.raises(ValueError, match="unique"):
        grids_dataset([a, a], crs_wkt)
    with pytest.raises(ValueError, match="WKT"):
        grids_dataset([a], "EPSG:3435")


def test_coordinates_and_with_values():
    g = Grid("g", sample()[::-1], xmin=10, ymin=20, dx=1, dy=2, origin="upper")
    np.testing.assert_array_equal(g.x, [10, 11, 12, 13])
    np.testing.assert_array_equal(g.y, [24, 22, 20])
    h = g.with_values(g.values + 1, id="h")
    assert (h.id, h.origin, h.xmin) == ("h", "upper", 10) and g.id == "g"
    with pytest.raises(ValueError, match="shape"):
        g.with_values(np.zeros((2, 2)))
