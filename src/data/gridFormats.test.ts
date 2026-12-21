/** Grids in every format, kept as they are: a folder without a .prj takes the grids' own CRS. */
import { describe, expect, it } from 'vitest';
import { crsDefinition, epsgOf, geoKeysCrs, readHeightField, sameCoordinates } from '@data-exp-lab/geo';
import { writeBandGeoTiff, writeRgbGeoTiff } from '../../scripts/lib/tiff.ts';
import { loadDataset } from './dataset.ts';
import { datasetFilesFromMap, droppedFetch, DROPPED_BASE_URL } from './droppedFiles.ts';
import { openFiles, type FileTarget } from './openFiles.ts';
import { resolveDatasetLayout } from './resolveDataset.ts';
import type { RegularGrid } from '@data-exp-lab/formats';
import { HOLE_SCHEMAS } from '@data-exp-lab/formats';

/** NAD83 / Conus Albers (EPSG:5070) in ESRI's WKT, as a .prj beside a grid would have it. */
const ALBERS_WKT =
  'PROJCS["NAD_1983_Contiguous_USA_Albers",GEOGCS["GCS_North_American_1983",DATUM["D_North_American_1983",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Albers"],PARAMETER["False_Easting",0.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",-96.0],PARAMETER["Standard_Parallel_1",29.5],PARAMETER["Standard_Parallel_2",45.5],PARAMETER["Latitude_Of_Origin",23.0],UNIT["Meter",1.0]]';

const X0 = -780000;
const Y0 = 1900000;

/** 4 x 3 pixels of 400 m in EPSG:5070, metres, the top-right pixel empty (-32768). */
function albersTiff(opts: { verticalUnit?: number; base?: number; nodata?: number | null } = {}): Uint8Array {
  const values = Int16Array.from({ length: 12 }, (_, k) => (k === 3 ? -32768 : (opts.base ?? 1500) + k));
  const nodata = opts.nodata === null ? {} : { nodata: opts.nodata ?? -32768 };
  return writeBandGeoTiff({ width: 4, height: 3, values, resolution: 400, west: X0, north: Y0, epsg: 5070, verticalUnit: opts.verticalUnit, ...nodata });
}

/** An ESRI ASCII grid over the same area, 100 m lower. */
const ascii = `ncols 4\nnrows 3\nxllcorner ${X0}\nyllcorner ${Y0 - 1200}\ncellsize 400\nNODATA_value -9999\n1400 1401 1402 1403\n1404 1405 1406 1407\n1408 1409 1410 1411\n`;

const file = (name: string, data: string | Uint8Array): [string, File] => [name, new File([data as BlobPart], name)];

describe('reading grids as their files have them', () => {
  it('reads a GeoTIFF height field: its CRS, nodata, and the unit when it names one', async () => {
    const plain = await readHeightField(albersTiff().slice().buffer as ArrayBuffer, 'geotiff', 'a.tif');
    expect(plain.crs).toBe('EPSG:5070');
    expect(plain.unit).toBeUndefined();
    expect([plain.grid.nx, plain.grid.ny, plain.grid.xmin, plain.grid.ymin, plain.grid.dx, plain.grid.dy]).toEqual([4, 3, X0 + 200, Y0 - 1000, 400, 400]);
    // Bottom row first: the top row (pixels 0-3, the last empty) is row 2.
    expect(Array.from(plain.grid.values.slice(8))).toEqual([1500, 1501, 1502, NaN]);
    const feet = await readHeightField(albersTiff({ verticalUnit: 9002 }).slice().buffer as ArrayBuffer, 'geotiff', 'a.tif');
    expect(feet.unit).toBe('ft');
  });

  it.each([
    ['states no nodata', null],
    ['states a nodata int16 cannot hold', 3.4e38],
  ])('takes the int16 minimum as empty when the file %s', async (_, nodata) => {
    const read = await readHeightField(albersTiff({ nodata }).slice().buffer as ArrayBuffer, 'geotiff', 'a.tif');
    expect(Number.isNaN(read.grid.values[11])).toBe(true);
    expect(read.grid.values[0]).toBe(1508);
  });

  it('finds a GeoTIFF’s CRS: an EPSG code, or ESRI’s WKT for a user-defined projection, never the geographic base alone', () => {
    expect(geoKeysCrs({ GTModelTypeGeoKey: 1, ProjectedCSTypeGeoKey: 5070, GeographicTypeGeoKey: 4269 })).toEqual({ epsg: 5070 });
    expect(geoKeysCrs({ GTModelTypeGeoKey: 1, ProjectedCSTypeGeoKey: 32767, GeographicTypeGeoKey: 4269, PCSCitationGeoKey: `ESRI PE String = ${ALBERS_WKT}` })).toEqual({ wkt: ALBERS_WKT });
    expect(geoKeysCrs({ GTModelTypeGeoKey: 1, ProjectedCSTypeGeoKey: 32767, GeographicTypeGeoKey: 4269 })).toEqual({});
    expect(geoKeysCrs({ GTModelTypeGeoKey: 2, GeographicTypeGeoKey: 4326 })).toEqual({ epsg: 4326 });
  });

  it('reads the EPSG code a definition names for itself', () => {
    expect(epsgOf('EPSG:26916')).toBe(26916);
    expect(epsgOf(crsDefinition('EPSG:5070'))).toBe(5070);
    expect(epsgOf('PROJCS["x",GEOGCS["y",AUTHORITY["EPSG","4269"]],UNIT["metre",1],AUTHORITY["EPSG","26916"]]')).toBe(26916);
    expect(epsgOf(ALBERS_WKT)).toBeNull();
  });

  it('tells the same CRS apart from another, whatever it is written as', () => {
    const box: [number, number, number, number] = [X0, X0 + 1600, Y0 - 1200, Y0];
    expect(sameCoordinates('EPSG:5070', ALBERS_WKT, box, 1)).toBe(true);
    expect(sameCoordinates('EPSG:5070', crsDefinition('EPSG:5070'), box, 1)).toBe(true);
    expect(sameCoordinates('EPSG:26913', ALBERS_WKT, box, 1)).toBe(false);
    expect(sameCoordinates('not a crs', ALBERS_WKT, box, 1)).toBe(false);
  });

  it('loads a folder of GeoTIFF and ESRI ASCII grids with no .prj in the grids’ own CRS, unconverted but for feet', async () => {
    const files = new Map([
      file('top.tif', albersTiff()),
      file('base.asc', ascii),
      file('base.prj', ALBERS_WKT),
      file('top.tfw', '400\n0\n0\n-400\n-779800\n1899800\n'),
      file('map.tif', writeRgbGeoTiff({ width: 2, height: 2, rgb: new Uint8Array(12).fill(200), resolution: 0.01, west: -105, north: 40 })),
    ]);
    const { layout, skipped } = await resolveDatasetLayout(datasetFilesFromMap(files));
    expect(skipped).toEqual([]);
    expect(layout.prjPath).toBeUndefined();
    expect(layout.surfaces.map((s) => [s.file, s.format, s.crs ? 'prj' : 'own'])).toEqual([
      ['top.tif', 'geotiff', 'own'],
      ['base.asc', 'esri-ascii', 'prj'],
    ]);
    expect(layout.crs).toBe('EPSG:5070');
    expect(layout.images?.map((im) => im.file)).toEqual(['map.tif']);

    const dataset = await loadDataset(DROPPED_BASE_URL, droppedFetch(files, layout));
    const [top, base] = dataset.surfaces;
    expect(top.grid.xmin).toBe(X0 + 200);
    expect(top.grid.values[0]).toBeCloseTo(1508 / 0.3048, 3);
    expect(Number.isNaN(top.grid.values[11])).toBe(true);
    expect(base.grid.values[0]).toBeCloseTo(1408 / 0.3048, 3);
  });

  it('refuses a grid in another CRS than the scene’s rather than reprojecting it', async () => {
    const files = new Map([file('top.tif', albersTiff()), file('utm.asc', ascii), file('utm.prj', 'EPSG:26913')]);
    const { layout } = await resolveDatasetLayout(datasetFilesFromMap(files));
    await expect(loadDataset(DROPPED_BASE_URL, droppedFetch(files, layout))).rejects.toThrow(/utm\.asc.*EPSG:26913.*EPSG:5070.*not reprojected/);
  });

  it('opens grid files one by one, with a .prj of the same name as the CRS', async () => {
    const surfaces: [string, RegularGrid][] = [];
    const target: FileTarget = {
      holeSchemas: HOLE_SCHEMAS,
      taken: new Set(),
      putTable: () => {},
      putHoles: () => ({ summary: '', warnings: [] }),
      putSurface: (id, _label, _color, grid) => void surfaces.push([id, grid]),
      sceneCrs: ALBERS_WKT,
    };
    const said = await openFiles([file('top.tif', albersTiff())[1], file('base.asc', ascii)[1], file('base.prj', ALBERS_WKT)[1], file('far.asc', ascii)[1], file('far.prj', 'EPSG:26913')[1]], target);
    expect(surfaces.map(([id]) => id)).toEqual(['top', 'base']);
    expect(said.find((s) => s.startsWith('base.asc'))).toMatch(/metres/);
    expect(said.find((s) => s.startsWith('far.asc'))).toMatch(/not opened.*not reprojected/);
    expect(said.some((s) => s.startsWith('base.prj'))).toBe(false);
  });
});
