"""The viewer's in-page Python module (src/python/viewer.py): its table conversions, in CPython."""

import importlib.util
import math
import sys
import types
from pathlib import Path

import numpy as np
import pytest

VIEWER = Path(__file__).resolve().parents[2] / "src" / "python" / "viewer.py"


@pytest.fixture(scope="module")
def viewer():
    sys.modules["_zmap_bridge"] = types.ModuleType("_zmap_bridge")
    spec = importlib.util.spec_from_file_location("zv_viewer_module", VIEWER)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    yield module
    del sys.modules[spec.name]
    del sys.modules["_zmap_bridge"]


def test_table_out_reads_tables_dicts_and_frames(viewer):
    t = viewer.Table("t", {"v": np.array([1, 2, 3]), "s": np.array(["a", None, "a"], dtype=object)})
    cols = viewer._table_out(t)
    assert [c[:2] for c in cols] == [("v", "number"), ("s", "category")]
    assert cols[0][2].dtype == np.float64
    assert cols[1][2].tolist() == [0, -1, 0] and cols[1][3] == ["a"]
    # Text with NaN as its missing value, as pandas gives it, and booleans as numbers.
    cols = viewer._table_out({"s": ["x", math.nan, "y"], "b": [True, False, True]})
    assert cols[0][2].tolist() == [0, -1, 1] and cols[0][3] == ["x", "y"]
    assert cols[1][2].tolist() == [1.0, 0.0, 1.0]


def test_table_out_reads_a_frame_like_object(viewer):
    class Series:
        def __init__(self, v):
            self.v = v

        def to_numpy(self):
            return np.asarray(self.v)

    class Frame:
        columns = ["x", "y"]

        def __getitem__(self, k):
            return Series({"x": [1.5, 2.5], "y": [3, 4]}[k])

    assert [c[2].tolist() for c in viewer._table_out(Frame())] == [[1.5, 2.5], [3.0, 4.0]]


def test_table_out_refuses_what_is_not_a_table(viewer):
    with pytest.raises(ValueError, match="rows"):
        viewer._table_out({"a": [1, 2], "b": [1]})
    with pytest.raises(ValueError, match="1-D"):
        viewer._table_out({"a": np.zeros((2, 2))})
    with pytest.raises(TypeError):
        viewer._table_out([1, 2, 3])
    with pytest.raises(ValueError, match="no columns"):
        viewer._table_out({})
