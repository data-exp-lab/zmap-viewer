import { describe, expect, it } from 'vitest';
import { formatZmap } from '../../scripts/lib/synthetic.ts';
import { resolveDatasetLayout, type DatasetFiles } from './resolveDataset.ts';

function grid(z: number): string {
  return formatZmap({
    name: 'T',
    fieldWidth: 15,
    nullValue: 1e31,
    nx: 3,
    ny: 2,
    xmin: 0,
    xmax: 20,
    ymin: 0,
    ymax: 10,
    dx: 10,
    dy: 10,
    values: new Float32Array([z, z, z, z, z, z]),
  });
}

/** In-memory dataset: paths are relative to the root; a directory exists if some file is under it. */
function memoryFiles(entries: Record<string, string>): DatasetFiles {
  const files = new Map(Object.entries(entries));
  const dirOf = (p: string): string => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '.');
  return {
    async list(dir) {
      return [...files.keys()].filter((p) => dirOf(p) === dir).map((p) => p.slice(p.lastIndexOf('/') + 1));
    },
    async readText(path) {
      const text = files.get(path);
      if (text === undefined) throw new Error(`${path}: not found`);
      return text;
    },
    async exists(path) {
      return files.has(path) || [...files.keys()].some((p) => p.startsWith(`${path}/`));
    },
  };
}

const layoutJson = (extra: Record<string, unknown>): string => JSON.stringify({ gridDir: 'grids', prjPath: 'p.prj', ...extra });
const surface = (id: string) => ({ id, label: id.toUpperCase(), file: id, color: '#4e79a7' });

describe('resolveDatasetLayout', () => {
  it('with surfaces listed, loads exactly those', async () => {
    const listed = [surface('b'), surface('a')];
    const { layout, skipped } = await resolveDatasetLayout(
      memoryFiles({ 'layout.json': layoutJson({ surfaces: listed }), 'grids/a': grid(1), 'grids/b': grid(2), 'grids/junk.txt': 'x' }),
    );
    expect(layout.surfaces).toEqual(listed);
    expect(skipped).toEqual([]);
  });

  it('without surfaces, scans gridDir and reports files that do not parse', async () => {
    const { layout, skipped } = await resolveDatasetLayout(
      memoryFiles({
        'layout.json': layoutJson({}),
        'grids/deep': grid(-500),
        'grids/shallow': grid(100),
        'grids/junk.txt': 'not a grid',
        'grids/.hidden': 'x',
        'grids/sub/other': grid(0),
      }),
    );
    expect(layout.surfaces.map((s) => s.file)).toEqual(['shallow', 'deep']);
    expect(layout.prjPath).toBe('p.prj');
    expect(skipped.map((s) => s.name)).toEqual(['junk.txt']);
  });

  it('without layout.json, uses the single .prj and scans the root', async () => {
    const { layout, skipped } = await resolveDatasetLayout(memoryFiles({ 'p.prj': 'x', top: grid(10), bottom: grid(-10) }));
    expect([layout.gridDir, layout.prjPath]).toEqual(['.', 'p.prj']);
    expect(layout.surfaces.map((s) => s.file)).toEqual(['top', 'bottom']);
    expect(skipped).toEqual([]);
  });

  it('without layout.json or a .prj, fails when no grid names its CRS', async () => {
    await expect(resolveDatasetLayout(memoryFiles({ top: grid(1) }))).rejects.toThrow(/no \.prj, and none of the grids.*coordinate system/);
  });

  it('without layout.json, fails naming the .prj files when there are several', async () => {
    await expect(resolveDatasetLayout(memoryFiles({ 'a.prj': 'x', 'b.PRJ': 'x' }))).rejects.toThrow(/a\.prj, b\.PRJ.*layout\.json/);
  });

  it('with only a crs, is an empty scene and scans nothing', async () => {
    const { layout, skipped } = await resolveDatasetLayout(memoryFiles({ 'layout.json': JSON.stringify({ crs: 'EPSG:26916' }), 'top.asc': grid(1) }));
    expect(layout).toEqual({ crs: 'EPSG:26916', surfaces: [] });
    expect(skipped).toEqual([]);
  });

  it('fails when gridDir is missing', async () => {
    await expect(resolveDatasetLayout(memoryFiles({ 'layout.json': layoutJson({}) }))).rejects.toThrow(/grids: grid directory not found/);
  });

  it('names layout.json when it is not valid JSON', async () => {
    await expect(resolveDatasetLayout(memoryFiles({ 'layout.json': '{ "gridDir": "grids",\n}' }))).rejects.toThrow(/layout\.json is not valid JSON/);
  });
});

describe('hole tables in a scanned folder', () => {
  it('become a hole set when a schema recognises them, and are not read as grids', async () => {
    const files = memoryFiles({
      'data.prj': 'PROJCS["x"]',
      'top.zmap': grid(10),
      'collar.csv': 'API,UTM_X,UTM_Y,BORE_ID,TD,ELEV_FT\n1,300000,4600000,T-1,30,900\n',
      'geol.csv': 'api,fmtop,fmbase,LITHOLOGY,INTERPRETED\n1,0,30,clay,Till\n',
      'other.csv': 'a,b\n1,2\n',
    });
    const { layout, skipped } = await resolveDatasetLayout(files);
    expect(layout.holes).toEqual([{ id: 'isgs_geostorm', label: 'ISGS GEOSTORM boreholes', files: ['collar.csv', 'geol.csv'], schema: 'isgs-geostorm' }]);
    expect(layout.surfaces.map((s) => s.file)).toEqual(['top.zmap']);
    expect(skipped.map((s) => s.name)).toEqual(['other.csv']);
  });
});
