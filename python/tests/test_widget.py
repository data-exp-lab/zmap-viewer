import copy
import json

import numpy as np
import pytest

from zmap_viewer import Grid, ZmapViewer


def doc_for(ids):
    return {
        "v": 1,
        "scene": {"verticalExaggeration": 25, "colorMode": "unit", "colormap": "Viridis (matplotlib)", "surfacesShareScale": False},
        "surfaces": {i: {"visible": True, "opacity": 1} for i in ids},
        "boundaries": {
            "state": {"visible": False, "color": "#0d0d0d", "width": 3},
            "county": {"visible": False, "color": "#e6e6e6", "width": 1},
            "drapeTarget": None,
        },
        "remote": {},
        "camera": None,
    }


@pytest.fixture
def viewer(crs_wkt, monkeypatch):
    g = Grid("a", np.arange(6, dtype=float).reshape(2, 3), xmin=0, ymin=0, dx=1, dy=1)
    v = ZmapViewer(grids=[g], crs=crs_wkt)
    v.sent = []
    monkeypatch.setattr(v, "send", lambda content, buffers=None: v.sent.append((content, buffers)))
    return v


def browser(v, msg):
    v._on_msg(v, msg, [])


def loaded(v, ids=("a",)):
    browser(v, {"type": "ready", "protocol": 2})
    browser(v, {"type": "snapshot", "doc": doc_for(ids)})
    v.sent.clear()
    return v


def test_sends_the_files_when_the_view_is_ready(viewer):
    browser(viewer, {"type": "ready", "protocol": 2})
    content, buffers = viewer.sent[0]
    assert content["type"] == "files"
    assert content["names"] == ["layout.json", "projection.prj", "grids/a.zmap"]
    assert len(buffers) == 3 and content["view"] is None


def test_refuses_an_old_widget_bundle(viewer):
    browser(viewer, {"type": "ready", "protocol": 1})
    assert viewer.sent == [] and viewer.status == "error"


def test_set_validates_and_sends(viewer):
    with pytest.raises(RuntimeError, match="not loaded"):
        viewer.set("scene.verticalExaggeration", 40)
    loaded(viewer)
    viewer.set("scene.verticalExaggeration", 40)
    assert viewer.document["scene"]["verticalExaggeration"] == 40
    assert viewer.sent[-1][0] == {"type": "changes", "changes": [{"path": ["scene", "verticalExaggeration"], "value": 40}]}
    for path, value in [("scene.verticalExaggeration", 1e9), ("scene.nope", 1), ("surfaces.a.opacity", "half"), ("nope.x", 1)]:
        with pytest.raises(Exception):
            viewer.set(path, value)
    assert viewer.document["scene"]["verticalExaggeration"] == 40
    assert len(viewer.sent) == 1


def test_browser_changes_update_the_mirror_and_reach_other_views(viewer):
    loaded(viewer)
    seen = []
    viewer.on_change(seen.append)
    browser(viewer, {"type": "changes", "changes": [{"path": ["surfaces", "a", "visible"], "value": False}]})
    assert viewer.document["surfaces"]["a"]["visible"] is False
    assert seen == [[{"path": ["surfaces", "a", "visible"], "value": False}]]
    assert viewer.sent[-1][0]["type"] == "changes"


@pytest.mark.parametrize(
    "changes",
    [
        [{"path": ["scene", "verticalExaggeration"], "value": -5}],
        [{"path": ["camera"], "value": {"position": [1e300, 0, 0]}}],
        [{"path": ["surfaces", "a", "opacity"], "value": 0.5}, {"path": ["dataset"], "value": "/etc/passwd"}],
        [{"path": "scene"}],
        "nonsense",
    ],
)
def test_invalid_browser_changes_are_ignored(viewer, changes):
    loaded(viewer)
    before = copy.deepcopy(viewer.document)
    browser(viewer, {"type": "changes", "changes": changes})
    assert viewer.document == before
    assert all(m[0]["type"] != "changes" for m in viewer.sent)


def test_invalid_snapshots_are_ignored(viewer):
    loaded(viewer)
    before = viewer.document
    browser(viewer, {"type": "snapshot", "doc": {"v": 2}})
    browser(viewer, {"type": "snapshot", "doc": {**doc_for(["a"]), "surfaces": {f"s{i}": {"visible": True, "opacity": 1} for i in range(40_000)}}})
    assert viewer.document is before


def test_messages_never_choose_files(viewer):
    browser(viewer, {"type": "ready", "protocol": 2, "dataset": "/etc"})
    assert viewer.sent[0][0]["names"] == ["layout.json", "projection.prj", "grids/a.zmap"]


def surface_parts(request, values, view="v1", part_bytes=None, **meta):
    """The layer messages a view sends for a surface, split like the browser does."""
    data = np.ascontiguousarray(values, dtype="<f4").tobytes()
    size = part_bytes or len(data)
    chunks = [data[i : i + size] for i in range(0, len(data), size)]
    ny, nx = values.shape
    base = {"type": "layer", "request": request, "view": view, "parts": len(chunks), "dtype": "float32",
            "kind": "surface", "id": "a", "label": "A", "color": "#123456",
            "grid": {"nx": nx, "ny": ny, "xmin": 0.0, "ymin": 0.0, "dx": 1.0, "dy": 1.0}, **meta}
    return [({**base, "part": i}, [c]) for i, c in enumerate(chunks)]


def test_layers_arrive_after_the_cell(viewer):
    loaded(viewer)
    seen = []
    req = viewer.request_layer("a", callback=seen.append)
    assert viewer.sent[-1][0] == {"type": "get", "request": 1, "id": "a"}
    with pytest.raises(RuntimeError, match="next cell"):
        req.result()
    z = np.arange(6, dtype=float).reshape(2, 3)
    z[1, 2] = np.nan
    parts = surface_parts(1, z, part_bytes=8)
    assert len(parts) == 3
    for msg, buffers in reversed(parts):
        viewer._on_msg(viewer, msg, buffers)
    g = req.result()
    assert seen == [req] and (g.id, g.label, g.color) == ("a", "A", "#123456")
    np.testing.assert_array_equal(g.values, z)


def test_a_second_view_does_not_mix_its_parts_in(viewer):
    loaded(viewer)
    req = viewer.request_layer("a")
    z = np.arange(6, dtype=float).reshape(2, 3)
    a, b = surface_parts(1, z, "va", part_bytes=12), surface_parts(1, z + 100, "vb", part_bytes=12)
    for msg, buffers in [a[0], b[0], b[1], a[1]]:
        viewer._on_msg(viewer, msg, buffers)
    np.testing.assert_array_equal(req.result().values, z + 100)


@pytest.mark.parametrize(
    "bad",
    [
        {"id": "b"},
        {"dtype": "float64"},
        {"grid": {"nx": 4, "ny": 2, "xmin": 0, "ymin": 0, "dx": 1, "dy": 1}},
        {"grid": {"nx": 3, "ny": 2, "xmin": 0, "ymin": 0, "dx": -1, "dy": 1}},
        {"kind": "file"},
    ],
)
def test_invalid_layers_fail_the_request(viewer, bad):
    loaded(viewer)
    req = viewer.request_layer("a")
    for msg, buffers in surface_parts(1, np.zeros((2, 3)), **bad):
        viewer._on_msg(viewer, msg, buffers)
    with pytest.raises(LookupError, match="invalid layer"):
        req.result()


def test_unrequested_layers_and_errors(viewer):
    loaded(viewer)
    for msg, buffers in surface_parts(99, np.zeros((2, 3))):
        viewer._on_msg(viewer, msg, buffers)
    req = viewer.request_layer("dem")
    browser(viewer, {"type": "layer", "request": 1, "view": "v", "error": 'no layer "dem" with data in the view'})
    with pytest.raises(LookupError, match="dem"):
        req.result()


def test_points_come_back_in_scene_coordinates(viewer):
    loaded(viewer)
    req = viewer.request_layer("dem")
    pos = np.array([[0, 0, 1], [10, 0, 2], [0, 10, 3], [10, 10, 4], [11, 10, 6]], dtype="<f4")
    msg = {"type": "layer", "request": 1, "view": "v", "part": 0, "parts": 1, "dtype": "float32", "kind": "points",
           "id": "dem", "label": "DEM", "attribution": "Elevation: somewhere", "origin": [1000, 2000, 0]}
    viewer._on_msg(viewer, msg, [pos.tobytes()])
    p = req.result()
    assert len(p) == 5 and p.attribution == "Elevation: somewhere"
    np.testing.assert_array_equal(p.x, [1000, 1010, 1000, 1010, 1011])
    g = p.to_grid("dem_grid", dx=10)
    assert (g.xmin, g.ymin, g.values.shape) == (1000, 2000, (2, 2))
    np.testing.assert_array_equal(g.values, [[1, 2], [3, 5]])
    like = Grid("l", np.zeros((3, 3)), xmin=1000, ymin=2000, dx=10, dy=10)
    np.testing.assert_array_equal(np.isnan(p.to_grid("x", like=like).values[2]), [True, True, True])


def test_put_grid_updates_in_place_and_survives_a_reload(viewer):
    loaded(viewer)
    g = Grid("a", np.arange(6, dtype=float).reshape(2, 3), xmin=0, ymin=0, dx=1, dy=1)
    viewer.put_grid(g.with_values(g.values * 2))
    content, buffers = viewer.sent[-1]
    assert content == {"type": "putSurface", "surface": {"id": "a", "label": "a", "color": "#4e79a7"},
                       "grid": {"nx": 3, "ny": 2, "xmin": 0.0, "ymin": 0.0, "dx": 1.0, "dy": 1.0}}
    np.testing.assert_array_equal(np.frombuffer(buffers[0], "<f4"), np.arange(6) * 2)
    viewer.put_grid(g.with_values(-g.values, id="b", positive="down"))
    viewer.remove_surface("a")
    viewer.sent.clear()
    browser(viewer, {"type": "ready", "protocol": 2})
    assert [m["type"] for m, _ in viewer.sent] == ["files", "removeSurface", "putSurface"]
    np.testing.assert_array_equal(np.frombuffer(viewer.sent[-1][1][0], "<f4"), np.arange(6))
    viewer.document["remote"]["dem"] = {}
    with pytest.raises(ValueError, match="remote"):
        viewer.put_grid(g.with_values(g.values, id="dem"))


def test_views_round_trip_through_files(viewer, tmp_path):
    loaded(viewer)
    viewer.camera = {"position": [2, -2, 1], "focalPoint": [0, 0, 0], "viewUp": [0, 0, 1], "viewAngle": 30, "parallel": False, "parallelScale": 1}
    viewer.save_view(tmp_path / "view.json")
    viewer.open_view(tmp_path / "view.json")
    assert viewer.sent[-1][0] == {"type": "view", "doc": json.loads((tmp_path / "view.json").read_text())}
    (tmp_path / "big.json").write_text(" " * 1_000_001)
    with pytest.raises(ValueError, match="1 MB"):
        viewer.open_view(tmp_path / "big.json")


def test_needs_one_data_source(crs_wkt):
    with pytest.raises(ValueError, match="either"):
        ZmapViewer()
