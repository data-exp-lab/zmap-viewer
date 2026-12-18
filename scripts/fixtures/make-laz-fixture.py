"""Writes the synthetic LAZ fixtures used by the EPT decode tests. All values are invented.

Run from the repository root:
    uv run --with 'laspy[lazrs]' --with numpy python -I scripts/fixtures/make-laz-fixture.py
"""

from pathlib import Path

import laspy
import numpy as np

FIXTURES = Path(__file__).resolve().parents[2] / "packages" / "remote" / "src" / "ept" / "__fixtures__"
SCALE = 0.01
OFFSET = (-9_815_000.0, 4_870_000.0, 100.0)
# Classes repeat with this cycle: per 10 points, three 1, four 2, one 7 and two 18.
CLASS_CYCLE = (1, 2, 7, 18, 2, 1, 2, 18, 1, 2)


def write(name: str, count: int, point_format: int, version: str) -> None:
    header = laspy.LasHeader(point_format=point_format, version=version)
    header.scales = np.full(3, SCALE)
    header.offsets = np.array(OFFSET)
    las = laspy.LasData(header)

    i = np.arange(count)
    # Raw integers, so the test can state the coordinates exactly.
    las.X = 123 + 250 * (i % 20)
    las.Y = -4567 + 175 * (i // 20)
    las.Z = 10_000 + 3 * i
    las.classification = np.resize(CLASS_CYCLE, count)
    # Flags share a byte with the class in the older point formats.
    las.withheld = i % 3 == 0
    las.key_point = i % 4 == 0
    las.write(str(FIXTURES / name), do_compress=True)


FIXTURES.mkdir(exist_ok=True)
write("synthetic.laz", 400, 1, "1.2")
write("synthetic-pf6.laz", 50, 6, "1.4")
