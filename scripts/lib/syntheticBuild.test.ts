import { appendFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LAYOUT_FILE, readLayout } from '../surfaces.config.ts';
import { makeSynthetic, SYNTHETIC_LAYOUT } from './synthetic.ts';
import { compareBuildData } from './syntheticBuild.ts';

const OPTS = { nx: 12, ny: 10, spacing: 45000, maxImageSize: 300 };

let root: string;
let reference: string;
let data: string;

/** Lays out `data` the way the dataset plugin writes `<outDir>/data/`. */
async function writeBuildData(): Promise<void> {
  rmSync(data, { recursive: true, force: true });
  const { layout } = await readLayout(reference);
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, LAYOUT_FILE), JSON.stringify(layout, null, 2) + '\n');
  cpSync(join(reference, layout.gridDir!), join(data, layout.gridDir!), { recursive: true });
  cpSync(join(reference, 'projection'), join(data, 'projection'), { recursive: true });
  cpSync(join(reference, 'images'), join(data, 'images'), { recursive: true });
  cpSync(join(reference, 'holes'), join(data, 'holes'), { recursive: true });
  cpSync(join(reference, 'points'), join(data, 'points'), { recursive: true });
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'zmap-viewer-build-check-'));
  reference = join(root, 'reference');
  data = join(root, 'data');
  makeSynthetic(reference, OPTS);
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('compareBuildData', () => {
  it('accepts a build of the reference dataset', async () => {
    await writeBuildData();
    expect(await compareBuildData(data, reference)).toEqual([]);
  });

  it('reports a grid whose contents differ', async () => {
    await writeBuildData();
    const grid = `${SYNTHETIC_LAYOUT.gridDir}/${SYNTHETIC_LAYOUT.surfaces[0].file}`;
    appendFileSync(join(data, grid), '\n');
    expect(await compareBuildData(data, reference)).toEqual([`differs from the synthetic dataset: ${grid}`]);
  });

  it('reports extra and missing files', async () => {
    await writeBuildData();
    const grid = `${SYNTHETIC_LAYOUT.gridDir}/${SYNTHETIC_LAYOUT.surfaces[1].file}`;
    unlinkSync(join(data, grid));
    mkdirSync(join(data, 'other'));
    writeFileSync(join(data, 'other', 'extra.prj'), 'x');
    expect(await compareBuildData(data, reference)).toEqual(['unexpected file: other/extra.prj', `missing file: ${grid}`]);
  });

  it('reports a different layout', async () => {
    await writeBuildData();
    writeFileSync(join(data, LAYOUT_FILE), '{}\n');
    expect(await compareBuildData(data, reference)).toEqual([`differs from the synthetic dataset: ${LAYOUT_FILE}`]);
  });

  it('ignores the layout $schema path', async () => {
    await writeBuildData();
    const { layout } = await readLayout(reference);
    writeFileSync(join(data, LAYOUT_FILE), JSON.stringify({ ...layout, $schema: '../elsewhere/layout.schema.json' }, null, 2) + '\n');
    expect(await compareBuildData(data, reference)).toEqual([]);
  });

  it('reports a missing data directory', async () => {
    expect(await compareBuildData(join(root, 'nope'), reference)).toEqual([`no data directory at ${join(root, 'nope')}`]);
  });
});
