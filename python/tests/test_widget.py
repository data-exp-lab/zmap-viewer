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
    browser(v, {"type": "ready", "protocol": 1})
    browser(v, {"type": "snapshot", "doc": doc_for(ids)})
    v.sent.clear()
    return v


def test_sends_the_files_when_the_view_is_ready(viewer):
    browser(viewer, {"type": "ready", "protocol": 1})
    content, buffers = viewer.sent[0]
    assert content["type"] == "files"
    assert content["names"] == ["layout.json", "projection.prj", "grids/a.zmap"]
    assert len(buffers) == 3 and content["view"] is None


def test_refuses_an_old_widget_bundle(viewer):
    browser(viewer, {"type": "ready", "protocol": 0})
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
    browser(viewer, {"type": "ready", "protocol": 1, "dataset": "/etc"})
    assert viewer.sent[0][0]["names"] == ["layout.json", "projection.prj", "grids/a.zmap"]


def test_add_grid_reloads_with_the_current_view(viewer):
    loaded(viewer)
    viewer.set("scene.verticalExaggeration", 10)
    viewer.add_grid(Grid("b", np.zeros((2, 2)), xmin=0, ymin=0, dx=1, dy=1))
    content, buffers = viewer.sent[-1]
    assert content["names"][-1] == "grids/b.zmap"
    assert content["view"]["scene"]["verticalExaggeration"] == 10
    with pytest.raises(ValueError, match="already"):
        viewer.add_grid(Grid("b", np.zeros((2, 2)), xmin=0, ymin=0, dx=1, dy=1))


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
