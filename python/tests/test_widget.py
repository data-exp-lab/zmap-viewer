import copy
import json

import numpy as np
import jsonschema
import pytest

from zmap_viewer import Grid, Lines, Points, ZmapViewer


def doc_for(ids):
    return {
        "v": 2,
        "scene": {"verticalExaggeration": 25, "colorMode": "unit", "colormap": "Viridis (matplotlib)", "surfacesShareScale": False, "scaleBar": {"visible": False, "at": None}},
        "layers": {i: {"kind": "surface", "visible": True, "opacity": 1} for i in ids},
        "remote": {},
        "camera": None,
        "selectedLayers": [],
        "logs": {"sortBy": None, "descending": False, "datum": "depth", "flattenOn": None, "fill": None, "curve": None, "collar": "file"},
        "groups": [],
        "fetched": {},
        "scripts": {},
        "modifiers": {},
        "stacks": {},
        "charts": {},
        "measurement": {"points": [], "on": []},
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
    browser(v, {"type": "ready", "protocol": 3})
    browser(v, {"type": "snapshot", "doc": doc_for(ids)})
    v.sent.clear()
    return v


def test_sends_the_files_when_the_view_is_ready(viewer):
    browser(viewer, {"type": "ready", "protocol": 3})
    content, buffers = viewer.sent[0]
    assert content["type"] == "files"
    assert content["names"] == ["layout.json", "projection.prj", "grids/a.zmap"]
    assert len(buffers) == 3 and content["view"] is None


def test_refuses_an_old_widget_bundle(viewer):
    browser(viewer, {"type": "ready", "protocol": 2})
    assert viewer.sent == [] and viewer.status == "error"


def test_set_validates_and_sends(viewer):
    with pytest.raises(RuntimeError, match="not loaded"):
        viewer.set("scene.verticalExaggeration", 40)
    loaded(viewer)
    viewer.set("scene.verticalExaggeration", 40)
    assert viewer.document["scene"]["verticalExaggeration"] == 40
    assert viewer.sent[-1][0] == {"type": "changes", "changes": [{"path": ["scene", "verticalExaggeration"], "value": 40}]}
    for path, value in [("scene.verticalExaggeration", 1e9), ("scene.nope", 1), ("layers.a.opacity", "half"), ("nope.x", 1)]:
        with pytest.raises(Exception):
            viewer.set(path, value)
    assert viewer.document["scene"]["verticalExaggeration"] == 40
    assert len(viewer.sent) == 1


def test_browser_changes_update_the_mirror_and_reach_other_views(viewer):
    loaded(viewer)
    seen = []
    viewer.on_change(seen.append)
    browser(viewer, {"type": "changes", "changes": [{"path": ["layers", "a", "visible"], "value": False}]})
    assert viewer.document["layers"]["a"]["visible"] is False
    assert seen == [[{"path": ["layers", "a", "visible"], "value": False}]]
    assert viewer.sent[-1][0]["type"] == "changes"


@pytest.mark.parametrize(
    "changes",
    [
        [{"path": ["scene", "verticalExaggeration"], "value": -5}],
        [{"path": ["camera"], "value": {"position": [1e300, 0, 0]}}],
        [{"path": ["layers", "a", "opacity"], "value": 0.5}, {"path": ["dataset"], "value": "/etc/passwd"}],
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
    browser(viewer, {"type": "snapshot", "doc": doc_for([f"s{i}" for i in range(40_000)])})
    assert viewer.document is before


def test_messages_never_choose_files(viewer):
    browser(viewer, {"type": "ready", "protocol": 3, "dataset": "/etc"})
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
    g = Grid("b", np.arange(6, dtype=float).reshape(2, 3), xmin=0, ymin=0, dx=1, dy=1)
    viewer.put_grid(g.with_values(g.values * 2))
    content, buffers = viewer.sent[-1]
    assert content == {"type": "putLayer", "layer": {"id": "b", "label": "b", "kind": "surface", "color": "#76b7b2"},
                       "grid": {"nx": 3, "ny": 2, "xmin": 0.0, "ymin": 0.0, "dx": 1.0, "dy": 1.0}}
    np.testing.assert_array_equal(np.frombuffer(buffers[0], "<f4"), np.arange(6) * 2)
    viewer.put_grid(g.with_values(-g.values, id="c", positive="down"))
    viewer.put_grid(g)
    viewer.remove_layer("c")
    assert viewer.sent[-1][0] == {"type": "removeLayer", "id": "c"}
    viewer.sent.clear()
    browser(viewer, {"type": "ready", "protocol": 3})
    assert [m["type"] for m, _ in viewer.sent] == ["files", "putLayer"]
    np.testing.assert_array_equal(np.frombuffer(viewer.sent[-1][1][0], "<f4"), np.arange(6))
    with pytest.raises(KeyError):
        viewer.remove_layer("a")
    with pytest.raises(ValueError, match="dataset's layers"):
        viewer.put_grid(g.with_values(g.values, id="a"))
    viewer.document["remote"]["dem"] = {}
    with pytest.raises(ValueError, match="remote"):
        viewer.put_grid(g.with_values(g.values, id="dem"))


def test_put_points_relative_to_an_origin(viewer):
    loaded(viewer)
    p = Points("wells", "Wells", "", np.array([1000.0, 1010.0]), np.array([2000.0, 2005.0]), np.array([550.0, 560.0]))
    viewer.put_points(p)
    content, buffers = viewer.sent[-1]
    assert content == {"type": "putLayer", "layer": {"id": "wells", "label": "Wells", "kind": "points"}, "origin": [1000.0, 2000.0, 0.0], "count": 2}
    np.testing.assert_array_equal(np.frombuffer(buffers[0], "<f4").reshape(-1, 3), [[0, 0, 550], [10, 5, 560]])
    np.testing.assert_array_equal(np.frombuffer(buffers[1], "<f4"), [550, 560])
    with pytest.raises(ValueError):
        viewer.put_points(Points("bad", "", "", np.array([1.0]), np.array([np.nan]), np.array([1.0])))
    with pytest.raises(ValueError):
        viewer.put_points(Points("Bad Id", "", "", np.array([1.0]), np.array([1.0]), np.array([1.0])))


def test_put_lines_as_counts_and_float64_pairs(viewer):
    loaded(viewer)
    viewer.put_lines(Lines("faults", [np.array([[-88, 40], [-88.1, 40.1]]), np.array([[-88.2, 40], [-88, 40.2], [-88.3, 40.3]])], label="Faults"))
    content, buffers = viewer.sent[-1]
    assert content == {"type": "putLayer", "layer": {"id": "faults", "label": "Faults", "kind": "lines"}, "coordinates": "lonlat", "counts": [2, 3]}
    np.testing.assert_array_equal(np.frombuffer(buffers[0], "<f8"), [-88, 40, -88.1, 40.1, -88.2, 40, -88, 40.2, -88.3, 40.3])
    with pytest.raises(ValueError):
        viewer.put_lines(Lines("one", [np.array([[0.0, 0.0]])]))
    with pytest.raises(ValueError):
        viewer.put_lines(Lines("utm", [np.zeros((2, 2))]), coordinates="utm")


def test_lines_come_back_split_by_count(viewer):
    loaded(viewer)
    req = viewer.request_layer("faults")
    xy = np.array([0, 0, 1, 1, 5, 5, 6, 6, 7, 7], dtype="<f8")
    msg = {"type": "layer", "request": 1, "view": "v", "part": 0, "parts": 1, "dtype": "float64", "kind": "lines",
           "id": "faults", "label": "Faults", "counts": [2, 3]}
    viewer._on_msg(viewer, msg, [xy.tobytes()])
    lines = req.result()
    assert len(lines) == 2 and lines.label == "Faults"
    np.testing.assert_array_equal(lines.lines[1], [[5, 5], [6, 6], [7, 7]])
    req = viewer.request_layer("faults")
    viewer._on_msg(viewer, {**msg, "request": 2, "counts": [2, 2]}, [xy.tobytes()])
    with pytest.raises(LookupError, match="invalid layer"):
        req.result()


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


def test_opens_views_saved_before_point_channels(crs_wkt):
    g = Grid("a", np.arange(6, dtype=float).reshape(2, 3), xmin=0, ymin=0, dx=1, dy=1)
    old = doc_for(["a"])
    old["layers"]["dem"] = {"kind": "points", "visible": True, "pointSize": 2, "opacity": 1, "colormap": "Grayscale"}
    v = ZmapViewer(grids=[g], crs=crs_wkt, view=old)
    assert v._start_view["layers"]["dem"] == {**old["layers"]["dem"], "colorBy": None, "range": None}
    bad = copy.deepcopy(old)
    bad["layers"]["dem"]["colorBy"] = 3
    with pytest.raises(jsonschema.ValidationError):
        ZmapViewer(grids=[g], crs=crs_wkt, view=bad)


def test_opens_views_saved_before_mesh_filters(crs_wkt):
    g = Grid("a", np.arange(6, dtype=float).reshape(2, 3), xmin=0, ymin=0, dx=1, dy=1)
    old = doc_for(["a"])
    old["layers"]["faults"] = {
        "kind": "mesh", "visible": True, "opacity": 1, "color": "#aabbcc", "colorMode": "color",
        "property": None, "colormap": "Grayscale", "range": None,
    }
    v = ZmapViewer(grids=[g], crs=crs_wkt, view=old)
    assert v._start_view["layers"]["faults"] == {**old["layers"]["faults"], "filter": None}
    filtered = copy.deepcopy(old)
    filtered["layers"]["faults"]["filter"] = [{"property": "N", "values": ["a"]}, {"property": "D", "range": [None, 2]}]
    v = ZmapViewer(grids=[g], crs=crs_wkt, view=filtered)
    assert v._start_view["layers"]["faults"] == filtered["layers"]["faults"]
    bad = copy.deepcopy(old)
    bad["layers"]["faults"]["filter"] = [{"property": "N"}]
    with pytest.raises(jsonschema.ValidationError):
        ZmapViewer(grids=[g], crs=crs_wkt, view=bad)


def test_a_view_from_before_groups_opens_with_none(viewer, tmp_path):
    view = doc_for(["a"])
    del view["groups"]
    path = tmp_path / "old.json"
    path.write_text(json.dumps(view))
    assert viewer._read_view(path)["groups"] == []


def test_views_saved_before_the_scale_bar_get_it_hidden():
    from zmap_viewer.widget import _with_point_coloring

    old = doc_for(["a"])
    del old["scene"]["scaleBar"]
    assert _with_point_coloring(old)["scene"]["scaleBar"] == {"visible": False, "at": None}
    placed = doc_for(["a"])
    placed["scene"]["scaleBar"] = {"visible": True, "at": [1.0, 2.0]}
    assert _with_point_coloring(placed)["scene"]["scaleBar"]["at"] == [1.0, 2.0]


def test_views_saved_before_measurements_have_none():
    from zmap_viewer.widget import _with_point_coloring

    old = doc_for(["a"])
    del old["measurement"]
    assert _with_point_coloring(old)["measurement"] == {"points": [], "on": []}
