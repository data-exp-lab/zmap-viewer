"""Writes from-python.zmap with the Python package's ZMAP writer.

Run from the repository root: uv run --project python python src/data/__fixtures__/from-python.py
zmap.test.ts parses the output, and python/tests/test_grids.py checks the writer still makes it.
"""

from pathlib import Path

import numpy as np

from zmap_viewer import Grid

z = np.arange(12, dtype=float).reshape(3, 4)  # 3 rows along y from ymin, 4 columns along x
z[2, 3] = np.nan
grid = Grid("from_python", z, xmin=1000, ymin=2000, dx=10, dy=20)
(Path(__file__).parent / "from-python.zmap").write_text(grid.to_zmap())
