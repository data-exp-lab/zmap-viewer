import { describe, expect, it } from 'vitest';
import { formatZmap } from '../../scripts/lib/synthetic.ts';
import { loadDataset } from './dataset.ts';
import {
  datasetFilesFromMap,
  droppedFetch,
  DROPPED_BASE_URL,
  filesFromDirectoryEntry,
  filesFromDrop,
  filesFromInput,
  NotAFolderError,
  stripRoot,
  type FsDirectoryEntry,
  type FsEntry,
  type FsFileEntry,
} from './droppedFiles.ts';
import { resolveDatasetLayout } from './resolveDataset.ts';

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

function folder(entries: Record<string, string>): Map<string, File> {
  return new Map(Object.entries(entries).map(([p, text]) => [p, new File([text], p.split('/').pop() ?? p)]));
}

const FALLBACK_BODY = 'from fallback';
const fallback = async (url: string): Promise<Response> => new Response(`${FALLBACK_BODY} ${url}`);

describe('stripRoot', () => {
  it('removes the folder name and keeps nested paths', () => {
    expect(stripRoot('mydata/grids/a.dat')).toBe('grids/a.dat');
    expect(stripRoot('mydata/layout.json')).toBe('layout.json');
    expect(stripRoot('mydata')).toBe('');
  });
});

describe('filesFromInput', () => {
  it('uses webkitRelativePath without the root folder', () => {
    const f = (rel: string): File => {
      const file = new File(['x'], rel.split('/').pop() ?? rel);
      Object.defineProperty(file, 'webkitRelativePath', { value: rel });
      return file;
    };
    const map = filesFromInput([f('mydata/layout.json'), f('mydata/a/b/p.prj'), f('mydata/a/g.dat')]);
    expect([...map.keys()].sort()).toEqual(['a/b/p.prj', 'a/g.dat', 'layout.json']);
  });
});

function fakeFile(name: string, file: File): FsFileEntry {
  return { isFile: true, isDirectory: false, name, file: (ok) => ok(file) };
}

function fakeDir(name: string, children: FsEntry[], batchSize = 2): FsDirectoryEntry {
  return {
    isFile: false,
    isDirectory: true,
    name,
    createReader() {
      let next = 0;
      return {
        readEntries(ok) {
          const batch = children.slice(next, next + batchSize);
          next += batchSize;
          ok(batch);
        },
      };
    },
  };
}

describe('filesFromDirectoryEntry', () => {
  it('reads every batch and nested directories, keyed relative to the root', async () => {
    const mk = (n: string): FsFileEntry => fakeFile(n, new File(['x'], n));
    const root = fakeDir('mydata', [mk('a'), mk('b'), mk('c'), fakeDir('sub', [mk('d'), mk('e'), mk('f')])]);
    const map = await filesFromDirectoryEntry(root);
    expect([...map.keys()].sort()).toEqual(['a', 'b', 'c', 'sub/d', 'sub/e', 'sub/f']);
  });
});

describe('filesFromDrop', () => {
  const item = (entry: FsEntry | null) => ({ kind: 'file', webkitGetAsEntry: () => entry });

  it('rejects a single file', async () => {
    const entry = fakeFile('a.dat', new File(['x'], 'a.dat'));
    await expect(filesFromDrop([item(entry)])).rejects.toThrow(NotAFolderError);
  });

  it('rejects several items and empty drops', async () => {
    const d = fakeDir('d', []);
    await expect(filesFromDrop([item(d), item(d)])).rejects.toThrow(/single folder/);
    await expect(filesFromDrop([])).rejects.toThrow(NotAFolderError);
  });

  it('reads a dropped folder', async () => {
    const root = fakeDir('d', [fakeFile('a', new File(['x'], 'a'))]);
    expect([...(await filesFromDrop([item(root)])).keys()]).toEqual(['a']);
  });
});

describe('droppedFetch', () => {
  it('serves layout.json, files, 404s, and sends other URLs to the fallback', async () => {
    const files = folder({ 'p.prj': 'prj', 'my grids/a b': grid(1) });
    const layout = { gridDir: 'my grids', prjPath: 'p.prj', surfaces: [] };
    const f = droppedFetch(files, layout, DROPPED_BASE_URL, fallback);

    expect(await (await f(`${DROPPED_BASE_URL}layout.json`)).json()).toEqual(layout);
    expect(await (await f(`${DROPPED_BASE_URL}p.prj`)).text()).toBe('prj');
    expect(await (await f(`${DROPPED_BASE_URL}my%20grids/a%20b`)).text()).toBe(grid(1));
    expect((await f(`${DROPPED_BASE_URL}nope`)).status).toBe(404);
    expect(await (await f('https://example.com/grid.gsb')).text()).toBe(`${FALLBACK_BODY} https://example.com/grid.gsb`);
  });
});

describe('dropped folder end to end', () => {
  const shallow = grid(100);
  const deep = grid(-500);

  async function load(files: Map<string, File>): Promise<string[]> {
    const { layout } = await resolveDatasetLayout(datasetFilesFromMap(files, 'mydata'));
    const ds = await loadDataset(DROPPED_BASE_URL, droppedFetch(files, layout, DROPPED_BASE_URL, fallback));
    return ds.surfaces.map((s) => s.id);
  }

  it('layout.json with surfaces, in nested directories', async () => {
    const layout = {
      gridDir: 'a/grids',
      prjPath: 'crs/p.prj',
      surfaces: [
        { id: 'one', label: 'One', file: 'deep', color: '#4e79a7' },
        { id: 'two', label: 'Two', file: 'shallow', color: '#f28e2b' },
      ],
    };
    const files = folder({ 'layout.json': JSON.stringify(layout), 'crs/p.prj': 'x', 'a/grids/deep': deep, 'a/grids/shallow': shallow });
    expect(await load(files)).toEqual(['one', 'two']);
  });

  it('layout.json without surfaces scans gridDir, shallowest first', async () => {
    const files = folder({
      'layout.json': JSON.stringify({ gridDir: 'g', prjPath: 'p.prj' }),
      'p.prj': 'x',
      'g/deep': deep,
      'g/shallow': shallow,
      'g/notes.txt': 'junk',
    });
    const { skipped } = await resolveDatasetLayout(datasetFilesFromMap(files));
    expect(skipped.map((s) => s.name)).toEqual(['notes.txt']);
    const ids = await load(files);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toMatch(/shallow/);
  });

  it('no layout.json: single .prj and the root scanned', async () => {
    const ids = await load(folder({ 'p.prj': 'x', deep, shallow }));
    expect(ids).toHaveLength(2);
    expect(ids[0]).toMatch(/shallow/);
  });

  it('no layout.json and two .prj files fails naming them', async () => {
    await expect(resolveDatasetLayout(datasetFilesFromMap(folder({ 'a.prj': 'x', 'b.prj': 'x', g: shallow })))).rejects.toThrow(/a\.prj, b\.prj/);
  });
});
