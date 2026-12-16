import json

import pytest

from zmap_viewer.dataset import dataset_files


def write(root, rel, text="x"):
    p = root / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text)


def names(root):
    return [n for n, _ in dataset_files(root)]


def test_layout_with_surfaces_sends_only_the_listed_grids(tmp_path):
    write(tmp_path, "layout.json", json.dumps({"gridDir": "grids", "prjPath": "p/x.prj", "surfaces": [{"file": "a"}]}))
    write(tmp_path, "p/x.prj")
    write(tmp_path, "grids/a")
    write(tmp_path, "grids/unlisted")
    write(tmp_path, "notes.txt")
    assert names(tmp_path) == ["layout.json", "p/x.prj", "grids/a"]


def test_layout_without_surfaces_sends_the_grid_folder(tmp_path):
    write(tmp_path, "layout.json", json.dumps({"gridDir": "grids", "prjPath": "x.prj"}))
    write(tmp_path, "x.prj")
    write(tmp_path, "grids/a")
    write(tmp_path, "grids/.hidden")
    write(tmp_path, "grids/sub/deeper")
    assert names(tmp_path) == ["layout.json", "x.prj", "grids/a"]


def test_no_layout_sends_the_top_level(tmp_path):
    write(tmp_path, "x.prj")
    write(tmp_path, "a.grd")
    write(tmp_path, "sub/b.grd")
    assert names(tmp_path) == ["a.grd", "x.prj"]


@pytest.mark.parametrize("layout", [{"gridDir": "..", "prjPath": "x.prj"}, {"gridDir": "g", "prjPath": "/etc/passwd"}])
def test_layout_paths_cannot_leave_the_folder(tmp_path, layout):
    root = tmp_path / "data"
    write(root, "layout.json", json.dumps(layout))
    write(root, "x.prj")
    (root / "g").mkdir()
    with pytest.raises(ValueError, match="outside"):
        dataset_files(root)


def test_links_out_of_the_folder_are_skipped(tmp_path):
    root = tmp_path / "data"
    write(root, "x.prj")
    write(tmp_path, "secret.txt")
    (root / "link.grd").symlink_to(tmp_path / "secret.txt")
    assert names(root) == ["x.prj"]
