import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONUS_GRID_URL } from '@data-exp-lab/geo';
import { makeSynthetic, SYNTHETIC_LAYOUT, SYNTHETIC_PRJ } from '../../scripts/lib/synthetic.ts';
import { loadSceneCrs, loadSceneTransform } from './sceneCrs.ts';

const NAD27 =
  'PROJCS["NAD_1927_StatePlane_Illinois_East_FIPS_1201",GEOGCS["GCS_North_American_1927",' +
  'DATUM["D_North_American_1927",SPHEROID["Clarke_1866",6378206.4,294.9786982]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],' +
  'PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000],PARAMETER["False_Northing",0.0],' +
  'PARAMETER["Central_Meridian",-88.33333333333333],PARAMETER["Scale_Factor",0.999975],' +
  'PARAMETER["Latitude_Of_Origin",36.66666666666666],UNIT["Foot_US",0.3048006096012192]]';

describe('loading from a layout', () => {
  let dir = '';
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'crs-'));
    makeSynthetic(dir, { nx: 4, ny: 4 });
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const serveDir = async (url: string): Promise<Response> => new Response(readFileSync(join(dir, url.replace('data/', ''))));

  it('loads the synthetic dataset as exact', async () => {
    expect((await loadSceneCrs(SYNTHETIC_LAYOUT, 'data/', serveDir)).trim()).toBe(SYNTHETIC_PRJ);
    const t = await loadSceneTransform(SYNTHETIC_LAYOUT, 'data/', serveDir);
    expect(t.datumStatus).toBe('exact');
  });

  it('reports a missing .prj', async () => {
    const missing = async (): Promise<Response> => new Response(null, { status: 404 });
    await expect(loadSceneTransform(SYNTHETIC_LAYOUT, 'data/', missing)).rejects.toThrow('HTTP 404');
  });

  it('asks for the datum grid with the same fetch', async () => {
    const urls: string[] = [];
    const t = await loadSceneTransform(SYNTHETIC_LAYOUT, 'data/', async (url) => {
      urls.push(url);
      return url === CONUS_GRID_URL ? new Response(null, { status: 503 }) : new Response(NAD27);
    });
    expect(urls).toEqual([`data/${SYNTHETIC_LAYOUT.prjPath}`, CONUS_GRID_URL]);
    expect(t.datumWarning).toContain('HTTP 503');
  });
});
