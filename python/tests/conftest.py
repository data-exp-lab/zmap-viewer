import json
from pathlib import Path

import pytest

from zmap_viewer import widget as widget_module

SCHEMA = Path(__file__).parents[2] / "schemas" / "viewer-document.schema.json"

# An invented transverse Mercator projection in US feet; not any real dataset's.
CRS_WKT = (
    'PROJCS["Synthetic_TM",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],'
    'PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],'
    'PARAMETER["False_Easting",0.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",-88.3],'
    'PARAMETER["Scale_Factor",1.0],PARAMETER["Latitude_Of_Origin",39.3],UNIT["Foot_US",0.3048006096012192]]'
)


@pytest.fixture(autouse=True)
def schema_from_repo(monkeypatch):
    """Tests use the schema in the repository, so they run without building the widget."""
    monkeypatch.setattr(widget_module, "_load_schema", lambda: json.loads(SCHEMA.read_text()))


@pytest.fixture
def crs_wkt():
    return CRS_WKT
