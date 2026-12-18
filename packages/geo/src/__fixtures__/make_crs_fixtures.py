"""Writes the cropped NADCON grid fixture and prints the PROJ control points used by crs.test.ts.

Run from the repository root:
    uv run --with pyproj --with tifffile --with imagecodecs --with numpy python -I packages/geo/src/__fixtures__/make_crs_fixtures.py
"""

import tempfile
import urllib.request
from pathlib import Path

import numpy as np
import tifffile
from pyproj import CRS, Transformer, proj_version_str

GRID_URL = "https://cdn.proj.org/us_noaa_conus.tif"
FIXTURE = Path(__file__).resolve().parent / "us_noaa_conus_il.tif"
# Node-aligned window around Illinois.
WEST, EAST, SOUTH, NORTH = -92.0, -87.0, 36.0, 43.0
POINTS = [(-88.3, 39.3), (-88.0, 37.9), (-87.7, 41.8), (-89.0, 40.5)]

NAD_TM = (
    'PROJCS["{name}",GEOGCS["{gcs}",DATUM["{datum}",SPHEROID[{spheroid}]],'
    'PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],'
    'PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",{fe}],PARAMETER["False_Northing",0.0],'
    'PARAMETER["Central_Meridian",-88.33333333333333],PARAMETER["Scale_Factor",0.999975],'
    'PARAMETER["Latitude_Of_Origin",36.66666666666666],UNIT["Foot_US",0.3048006096012192]]'
)
SYNTHETIC = (
    'PROJCS["Synthetic_Transverse_Mercator",'
    'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],'
    'PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],'
    'PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",0.0],PARAMETER["False_Northing",0.0],'
    'PARAMETER["Central_Meridian",-88.3],PARAMETER["Scale_Factor",1.0],'
    'PARAMETER["Latitude_Of_Origin",39.3],UNIT["Foot_US",0.3048006096012192]]'
)
NAD83 = NAD_TM.format(
    name="NAD_1983_StatePlane_Illinois_East_FIPS_1201_Feet",
    gcs="GCS_North_American_1983",
    datum="D_North_American_1983",
    spheroid='"GRS_1980",6378137.0,298.257222101',
    fe="984250.0",
)
NAD27 = NAD_TM.format(
    name="NAD_1927_StatePlane_Illinois_East_FIPS_1201",
    gcs="GCS_North_American_1927",
    datum="D_North_American_1927",
    spheroid='"Clarke_1866",6378206.4,294.9786982',
    fe="500000.0",
)


def crop(source: Path, dest: Path) -> None:
    with tifffile.TiffFile(source) as tif:
        page = tif.pages[0]
        data = page.asarray()
        dx, dy, _ = page.tags["ModelPixelScaleTag"].value
        _, _, _, x0, y0, _ = page.tags["ModelTiepointTag"].value
        geokeys = page.tags["GeoKeyDirectoryTag"].value
        metadata = page.tags["GDAL_METADATA"].value
    col0, col1 = round((WEST - x0) / dx), round((EAST - x0) / dx) + 1
    row0, row1 = round((y0 - NORTH) / dy), round((y0 - SOUTH) / dy) + 1
    window = np.ascontiguousarray(data[:, row0:row1, col0:col1])
    tifffile.imwrite(
        dest,
        window,
        photometric="minisblack",
        planarconfig="separate",
        compression="zlib",
        metadata=None,
        extratags=[
            (33550, "d", 3, (dx, dy, 0.0), True),
            (33922, "d", 6, (0.0, 0.0, 0.0, x0 + col0 * dx, y0 - row0 * dy, 0.0), True),
            (34735, "H", len(geokeys), geokeys, True),
            (42112, "s", 0, metadata, True),
        ],
    )


def main() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        full = Path(tmp) / "us_noaa_conus.tif"
        urllib.request.urlretrieve(GRID_URL, full)
        crop(full, FIXTURE)
        to_nad27 = Transformer.from_pipeline(
            "+proj=pipeline +step +proj=unitconvert +xy_in=deg +xy_out=rad "
            f"+step +inv +proj=hgridshift +grids={full} "
            "+step +proj=unitconvert +xy_in=rad +xy_out=deg"
        )
        to_mercator = Transformer.from_crs("EPSG:4326", "EPSG:3857", always_xy=True)
        print(f"PROJ {proj_version_str}")
        for name, wkt in (("synthetic", SYNTHETIC), ("nad83", NAD83), ("nad27", NAD27)):
            crs = CRS.from_wkt(wkt)
            project = Transformer.from_crs(crs.geodetic_crs, crs, always_xy=True)
            print(name)
            for lon, lat in POINTS:
                datum_lonlat = to_nad27.transform(lon, lat) if name == "nad27" else (lon, lat)
                x, y = project.transform(*datum_lonlat)
                mx, my = to_mercator.transform(lon, lat)
                print(f"  lonLat [{lon}, {lat}], mercator [{mx:.4f}, {my:.4f}], scene [{x:.4f}, {y:.4f}]")


if __name__ == "__main__":
    main()
