import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeSynthetic, SYNTHETIC_LAYOUT, SYNTHETIC_PRJ } from '../../scripts/lib/synthetic.ts';
import {
  CONUS_GRID_URL,
  createSceneTransform,
  datumFamily,
  loadSceneCrs,
  loadSceneTransform,
  normalizeWkt,
  type SceneTransform,
} from './crs.ts';

function stateplane(year: 1927 | 1983, spheroid: string, falseEasting: number): string {
  return (
    `PROJCS["NAD_${year}_StatePlane_Illinois_East_FIPS_1201",GEOGCS["GCS_North_American_${year}",` +
    `DATUM["D_North_American_${year}",SPHEROID[${spheroid}]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],` +
    `PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",${falseEasting}],PARAMETER["False_Northing",0.0],` +
    'PARAMETER["Central_Meridian",-88.33333333333333],PARAMETER["Scale_Factor",0.999975],' +
    'PARAMETER["Latitude_Of_Origin",36.66666666666666],UNIT["Foot_US",0.3048006096012192]]'
  );
}

const NAD83 = stateplane(1983, '"GRS_1980",6378137.0,298.257222101', 984250);
const NAD27 = stateplane(1927, '"Clarke_1866",6378206.4,294.9786982', 500000);

const gridFile = readFileSync(new URL('./__fixtures__/us_noaa_conus_il.tif', import.meta.url));
const grid = (): ArrayBuffer => new Uint8Array(gridFile).buffer;

// Control points from PROJ 9.8.1; regenerate with __fixtures__/make_crs_fixtures.py.
const LONLAT: [number, number][] = [
  [-88.3, 39.3],
  [-88.0, 37.9],
  [-87.7, 41.8],
  [-89.0, 40.5],
];
const MERCATOR: [number, number][] = [
  [-9829511.037, 4764735.5562],
  [-9796115.1898, 4565308.7824],
  [-9762719.3426, 5131067.3356],
  [-9907434.6806, 4938869.1758],
];
const CONTROL: Record<'synthetic' | 'nad83' | 'nad27', [number, number][]> = {
  synthetic: [
    [0, 0],
    [86566.4564, -509738.4462],
    [163601.7608, 911373.3606],
    [-194677.0013, 437908.1685],
  ],
  nad83: [
    [993683.1886, 958932.6081],
    [1080432.5725, 449237.8226],
    [1156936.4711, 1870346.6501],
    [798848.0353, 1396756.2846],
  ],
  nad27: [
    [509445.6636, 958898.2062],
    [596193.783, 449211.1591],
    [672705.6778, 1870298.8766],
    [314614.1745, 1396714.5036],
  ],
};

function expectClose(actual: [number, number], expected: [number, number], tolerance: number): void {
  expect(Math.abs(actual[0] - expected[0])).toBeLessThan(tolerance);
  expect(Math.abs(actual[1] - expected[1])).toBeLessThan(tolerance);
}

function expectControlPoints(t: SceneTransform, expected: [number, number][]): void {
  LONLAT.forEach((lonLat, i) => {
    // 0.01 ft
    expectClose(t.lonLatToScene(...lonLat), expected[i], 0.01);
    expectClose(t.toScene(...MERCATOR[i]), expected[i], 0.01);
    expectClose(t.sceneToLonLat(...expected[i]), lonLat, 1e-7);
    expectClose(t.fromScene(...expected[i]), MERCATOR[i], 0.01);
  });
}

describe('createSceneTransform', () => {
  it.each([
    ['synthetic', SYNTHETIC_PRJ, 'exact'],
    ['nad83', NAD83, 'approx-nad83'],
  ] as const)('matches PROJ and round-trips: %s', async (name, prj, status) => {
    const t = await createSceneTransform(prj);
    expect(t.datumStatus).toBe(status);
    expect(t.datumWarning === undefined).toBe(status === 'exact');
    expectControlPoints(t, CONTROL[name]);
    for (const m of MERCATOR) expectClose(t.fromScene(...t.toScene(...m)), m, 1e-6);
  });

  it('applies the NAD27 grid shift', async () => {
    const t = await createSceneTransform(NAD27, { gridData: grid() });
    expect(t.datumStatus).toBe('grid-shift');
    expect(t.datumWarning).toContain('NAD27');
    expectControlPoints(t, CONTROL.nad27);
  });

  it('gives NaN outside the NAD27 grid', async () => {
    const t = await createSceneTransform(NAD27, { gridData: grid() });
    expect(t.lonLatToScene(-120, 45)).toEqual([NaN, NaN]);
  });

  it('warns when NAD27 has no usable grid', async () => {
    for (const gridData of [undefined, new ArrayBuffer(16)]) {
      const t = await createSceneTransform(NAD27, { gridData });
      expect(t.datumStatus).toBe('unknown-shift');
      expect(t.datumWarning).toContain('not applied');
    }
  });

  it('warns about an unrecognised datum', async () => {
    const t = await createSceneTransform(NAD83.replace('D_North_American_1983', 'D_Invented_Datum'));
    expect(t.datumStatus).toBe('unknown-shift');
    expect(t.datumWarning).toContain('D_Invented_Datum');
  });

  it('treats a definition with TOWGS84 as exact', async () => {
    const t = await createSceneTransform(NAD27.replace('294.9786982]', '294.9786982],TOWGS84[-8,160,176,0,0,0,0]'));
    expect(t.datumStatus).toBe('exact');
  });

  it.each([
    ['US survey foot', 'UNIT["Foot_US",0.3048006096012192]', 0.3048006096012192],
    ['international foot', 'UNIT["Foot",0.3048]', 0.3048],
    ['meter', 'UNIT["Meter",1.0]', 1],
  ])('reads the linear unit: %s', async (_name, unit, meters) => {
    const t = await createSceneTransform(NAD83.replace('UNIT["Foot_US",0.3048006096012192]', unit));
    expect(t.linearUnitMeters).toBeCloseTo(meters, 12);
  });

  it('accepts single-quoted WKT', async () => {
    const t = await createSceneTransform(NAD83.replaceAll('"', "'"));
    expect(t.datumStatus).toBe('approx-nad83');
    expectControlPoints(t, CONTROL.nad83);
  });

  it('rejects a geographic CRS', async () => {
    const geographic = NAD83.slice(NAD83.indexOf('GEOGCS'), NAD83.indexOf(',PROJECTION'));
    await expect(createSceneTransform(geographic)).rejects.toThrow('projected');
  });

  it('transforms arrays in place, passing NaN through', async () => {
    const t = await createSceneTransform(SYNTHETIC_PRJ);
    const xs = Float64Array.of(MERCATOR[1][0], NaN);
    const ys = Float64Array.of(MERCATOR[1][1], NaN);
    t.toSceneBatch(xs, ys);
    expect([xs[0], ys[0]]).toEqual(t.toScene(...MERCATOR[1]));
    expect(xs[1]).toBeNaN();
    t.fromSceneBatch(xs, ys);
    expectClose([xs[0], ys[0]], MERCATOR[1], 1e-6);
    t.lonLatToSceneBatch(xs.fill(LONLAT[1][0]), ys.fill(LONLAT[1][1]));
    expectClose([xs[0], ys[0]], CONTROL.synthetic[1], 0.01);
    t.sceneToLonLatBatch(xs, ys);
    expectClose([xs[0], ys[0]], LONLAT[1], 1e-7);
    expect(() => t.toSceneBatch(xs, new Float64Array(1))).toThrow('length');
  });
});

describe('datumFamily', () => {
  it.each([
    ['D_WGS_1984', 'wgs84'],
    ['WGS_1984', 'wgs84'],
    ['World Geodetic System 1984 ensemble', 'wgs84'],
    ['D_North_American_1983_HARN', 'nad83'],
    ['North_American_Datum_1983', 'nad83'],
    ['D_North_American_1927', 'nad27'],
    ['North_American_Datum_1927', 'nad27'],
    ['D_North_American_1927_CGQ77', 'unknown'],
    ['D_WGS_1972', 'unknown'],
  ])('%s is %s', (name, family) => {
    expect(datumFamily(`GEOGCS["x",DATUM["${name}"]]`)).toBe(family);
  });
});

describe('normalizeWkt', () => {
  it('replaces single quotes around names but not apostrophes inside them', () => {
    expect(normalizeWkt(" PROJCS['O'Brien', GEOGCS[ 'x' ],UNIT['Foot',0.3048]] ")).toBe(
      'PROJCS["O\'Brien", GEOGCS[ "x" ],UNIT["Foot",0.3048]]',
    );
  });

  it('leaves double-quoted WKT unchanged', () => {
    expect(normalizeWkt(NAD83)).toBe(NAD83);
  });

  it('classifies the datum of single-quoted WKT', () => {
    expect(datumFamily(NAD27.replaceAll('"', "'"))).toBe('nad27');
  });
});

describe('loading from a layout', () => {
  let dir = '';
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'crs-'));
    makeSynthetic(dir, { nx: 4, ny: 4 });
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const serveDir = async (url: string): Promise<Response> => new Response(readFileSync(join(dir, url.replace('data/', ''))));

  it('loads the synthetic dataset as exact', async () => {
    expect(await loadSceneCrs(SYNTHETIC_LAYOUT, 'data/', serveDir)).toContain('Synthetic_Transverse_Mercator');
    const t = await loadSceneTransform(SYNTHETIC_LAYOUT, 'data/', serveDir);
    expect(t.datumStatus).toBe('exact');
  });

  it('reports a missing .prj', async () => {
    const missing = async (): Promise<Response> => new Response(null, { status: 404 });
    await expect(loadSceneTransform(SYNTHETIC_LAYOUT, 'data/', missing)).rejects.toThrow('HTTP 404');
  });

  it('downloads the grid for NAD27', async () => {
    const urls: string[] = [];
    const t = await loadSceneTransform(SYNTHETIC_LAYOUT, 'data/', async (url) => {
      urls.push(url);
      return new Response(url === CONUS_GRID_URL ? grid() : NAD27);
    });
    expect(urls).toEqual([`data/${SYNTHETIC_LAYOUT.prjPath}`, CONUS_GRID_URL]);
    expect(t.datumStatus).toBe('grid-shift');
  });

  it('warns if the grid cannot be downloaded', async () => {
    const t = await loadSceneTransform(SYNTHETIC_LAYOUT, 'data/', async (url) => {
      if (url === CONUS_GRID_URL) throw new Error('offline');
      return new Response(NAD27);
    });
    expect(t.datumStatus).toBe('unknown-shift');
    expect(t.datumWarning).toContain('offline');
  });
});

describe('crsName', () => {
  it('reads the name of a projected or geographic system', async () => {
    const { crsName } = await import('./crs');
    expect(crsName('PROJCS["My_Projection",GEOGCS["GCS_X",DATUM["D_X"]]]')).toBe('My_Projection');
    expect(crsName(' GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984"]]')).toBe('GCS_WGS_1984');
    expect(crsName('nonsense')).toBe('');
  });
});
