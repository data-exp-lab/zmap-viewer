import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatZmap } from '../../scripts/lib/synthetic.ts';
import { readLayout } from '../../scripts/surfaces.config.ts';
import { multipatchShp } from './__fixtures__/shapefileBytes.ts';
import { entryDefaults } from './dataTypes.ts';
import { datasetFilesFromMap } from './droppedFiles.ts';
import { validateLayout } from './layout.ts';
import { resolveDatasetLayout, type DatasetFiles } from './resolveDataset.ts';
import { shapefileMeshType } from './shapefileMesh.ts';
import { MAX_SHP_BYTES } from './shapefileScan.ts';

/** A `.shp` header of `shapeType`, declaring `length` bytes. */
function header(shapeType: number, length = 100): Uint8Array {
  const out = new Uint8Array(100);
  const view = new DataView(out.buffer);
  view.setInt32(0, 9994);
  view.setInt32(24, length / 2);
  view.setInt32(28, 1000, true);
  view.setInt32(32, shapeType, true);
  return out;
}

const points = header(11);
const mesh = multipatchShp([null]);
const grid = formatZmap({ name: 'T', fieldWidth: 15, nullValue: 1e31, nx: 2, ny: 2, xmin: 0, xmax: 10, ymin: 0, ymax: 10, dx: 10, dy: 10, values: new Float32Array(4) });

/** A dataset in memory that fails if a shapefile or dBASE file is read past a `.shp`'s header. */
function folder(entries: Record<string, string | Uint8Array>): DatasetFiles {
  const files = new Map(Object.entries(entries));
  const get = (path: string): string | Uint8Array => {
    const content = files.get(path);
    if (content === undefined) throw new Error(`${path}: not found`);
    return content;
  };
  const whole = (path: string): string | Uint8Array => {
    if (/\.(shp|shx|dbf)$/i.test(path)) throw new Error(`${path} was read whole`);
    return get(path);
  };
  const encode = (c: string | Uint8Array): Uint8Array => (typeof c === 'string' ? new TextEncoder().encode(c) : c);
  return {
    list: async (dir) => (dir === '.' ? [...files.keys()].filter((p) => !p.includes('/')) : []),
    readText: async (path) => String(whole(path)),
    readBytes: async (path) => new Uint8Array(encode(whole(path))).buffer,
    async readRange(path, start, length) {
      if (!/\.shp$/i.test(path) || start + length > 100) throw new Error(`${path}: read ${length} bytes from ${start}`);
      return encode(get(path)).subarray(start, start + length);
    },
    exists: async (path) => files.has(path),
  };
}

const huge = header(31, 300 * 1024 * 1024);
const large = { largeMeshes: true };

const summary = (data: { id: string; type: string; visible?: boolean }[] = []) => data.map((d) => [d.id, d.type, d.visible]);

describe('shapefiles in a folder without a layout', () => {
  it('lists point shapefiles by name with the files beside each, the first shown', async () => {
    const { layout, skipped } = await resolveDatasetLayout(
      folder({ 'b wells.shp': header(1), 'Picks.SHP': points, 'Picks.DBF': 'x', 'Picks.shx': 'x', 'Picks.cpg': 'x', 'Picks.prj': 'own', 'notes.shp.xml': 'x' }),
    );
    expect(layout.surfaces).toEqual([]);
    expect(layout.data).toEqual([
      { id: 'picks', label: 'Picks', type: 'shapefile-points', files: ['Picks.SHP', 'Picks.DBF', 'Picks.shx', 'Picks.prj', 'Picks.cpg'], visible: true },
      { id: 'b_wells', label: 'b wells', type: 'shapefile-points', files: ['b wells.shp'], visible: false },
    ]);
    expect(layout.prjPath).toBe('Picks.prj');
    expect(skipped).toEqual([]);
    expect(validateLayout(layout, 'test')).toBe(layout);
  });

  it('lists meshes', async () => {
    const { layout } = await resolveDatasetLayout(folder({ 'faults.shp': mesh, 'top.shp': mesh, 'faults.prj': 'own' }));
    expect(summary(layout.data)).toEqual([
      ['faults', 'shapefile-mesh', true],
      ['top', 'shapefile-mesh', false],
    ]);
  });

  it('shows the first of each kind when there are both', async () => {
    const { layout } = await resolveDatasetLayout(folder({ 'a.shp': mesh, 'b.shp': points, 'c.shp': mesh, 'd.shp': points, 'scene.prj': 'x' }));
    expect(summary(layout.data)).toEqual([
      ['a', 'shapefile-mesh', true],
      ['b', 'shapefile-points', true],
      ['c', 'shapefile-mesh', false],
      ['d', 'shapefile-points', false],
    ]);
    expect(layout.prjPath).toBe('scene.prj');
  });

  it('adds them beside grids, which keep their ids and the scene CRS', async () => {
    const { layout } = await resolveDatasetLayout(folder({ 'top.zmap': grid, 'top.shp': points, 'top.prj': 'own', 'scene.prj': 'x' }));
    expect(layout.surfaces.map((s) => s.id)).toEqual(['top']);
    expect(summary(layout.data)).toEqual([['top_2', 'shapefile-points', true]]);
    expect(layout.prjPath).toBe('scene.prj');
  });

  it('does not take the scene CRS from a shapefile when there are grids', async () => {
    await expect(resolveDatasetLayout(folder({ 'top.zmap': grid, 'a.shp': points, 'a.prj': 'own' }))).rejects.toThrow(/none of the grids/);
  });

  it('takes the scene CRS from the first shapefile that has a .prj', async () => {
    const { layout } = await resolveDatasetLayout(folder({ 'a.shp': points, 'b.shp': points, 'b.prj': 'b', 'c.shp': points, 'c.prj': 'c' }));
    expect(layout.prjPath).toBe('b.prj');
  });

  it('needs a .prj when there are no grids', async () => {
    await expect(resolveDatasetLayout(folder({ 'a.shp': points }))).rejects.toThrow(/no \.prj.*add a \.prj/);
  });

  it('reports unsupported types, oversized meshes and corrupt headers as skipped', async () => {
    const corrupt = points.slice();
    corrupt[3] = 0;
    const { layout, skipped } = await resolveDatasetLayout(
      folder({
        'ok.shp': points,
        'ok.prj': 'x',
        'lines.shp': header(3),
        'huge.shp': header(31, MAX_SHP_BYTES + 2),
        'bad.shp': corrupt,
        'short.shp': points.slice(0, 40),
      }),
    );
    expect(layout.data?.map((d) => d.id)).toEqual(['ok']);
    expect(Object.fromEntries(skipped.map((s) => [s.name, s.error]))).toEqual({
      'bad.shp': expect.stringMatching(/not a shapefile/),
      'huge.shp': expect.stringMatching(/over 200 MB/),
      'lines.shp': expect.stringMatching(/shape type 3/),
      'short.shp': expect.stringMatching(/truncated/),
    });
  });

  it('lists an oversized mesh hidden and simplified, reading only its header', async () => {
    const { layout, skipped } = await resolveDatasetLayout(
      folder({ 'big.shp': huge, 'big.shx': 'x', 'big.dbf': 'x', 'small.shp': mesh, 'top.shp': mesh, 'scene.prj': 'x' }),
      large,
    );
    expect(layout.data).toEqual([
      {
        id: 'big',
        label: 'big (300 MB, loads simplified to 50 ft)',
        type: 'shapefile-mesh',
        files: ['big.shp', 'big.dbf', 'big.shx'],
        options: { simplify: 50 },
        visible: false,
        frame: false,
      },
      { id: 'small', label: 'small', type: 'shapefile-mesh', files: ['small.shp'], visible: true },
      { id: 'top', label: 'top', type: 'shapefile-mesh', files: ['top.shp'], visible: false },
    ]);
    expect(skipped).toEqual([]);
    expect(validateLayout(layout, 'test')).toBe(layout);
  });

  it('reads a mesh of exactly the size limit whole', async () => {
    const { layout } = await resolveDatasetLayout(folder({ 'a.shp': header(31, MAX_SHP_BYTES), 'a.prj': 'x' }), large);
    expect(layout.data).toEqual([{ id: 'a', label: 'a', type: 'shapefile-mesh', files: ['a.shp', 'a.prj'], visible: true }]);
  });

  it('skips an oversized mesh with no .shx', async () => {
    const { layout, skipped } = await resolveDatasetLayout(folder({ 'big.shp': huge, 'ok.shp': points, 'ok.prj': 'x' }), large);
    expect(layout.data?.map((d) => d.id)).toEqual(['ok']);
    expect(skipped).toEqual([{ name: 'big.shp', error: expect.stringMatching(/300 MB.*no \.shx/) }]);
  });

  it('keeps an oversized mesh from framing the scene only when something else can', async () => {
    const big = { 'big.shp': huge, 'big.SHX': 'x', 'scene.prj': 'x' };
    const alone = await resolveDatasetLayout(folder(big), large);
    expect(alone.layout.data).toEqual([expect.objectContaining({ id: 'big', visible: false })]);
    expect(alone.layout.data![0]).not.toHaveProperty('frame');
    const besideGrid = await resolveDatasetLayout(folder({ ...big, 'top.zmap': grid }), large);
    expect(besideGrid.layout.data).toEqual([expect.objectContaining({ id: 'big', visible: false, frame: false })]);
  });

  it('says why each shapefile was skipped when nothing is left to show', async () => {
    await expect(resolveDatasetLayout(folder({ 'lines.shp': header(3), 'x.prj': 'x' }))).rejects.toThrow(/no grid files.*\n\s+lines\.shp: shape type 3/s);
  });

  it('leaves a folder with a layout alone', async () => {
    const { layout } = await resolveDatasetLayout(
      folder({ 'layout.json': JSON.stringify({ gridDir: '.', prjPath: 'p.prj' }), 'top.zmap': grid, 'a.shp': points }),
    );
    expect(layout.data).toBeUndefined();
  });

  it('resolves a folder without shapefiles as before', async () => {
    const { layout } = await resolveDatasetLayout(folder({ 'top.zmap': grid, 'p.prj': 'x' }));
    expect(layout).toEqual({ gridDir: '.', prjPath: 'p.prj', surfaces: [expect.objectContaining({ id: 'top' })] });
  });

  it('asks an opened folder only for the header of each .shp', async () => {
    const slices: [number | undefined, number | undefined][] = [];
    const shp = new File([new Uint8Array(points), new Uint8Array(1000)], 'a.shp');
    const slice = shp.slice.bind(shp);
    shp.slice = (start, end) => {
      slices.push([start, end]);
      return slice(start, end);
    };
    shp.arrayBuffer = () => Promise.reject(new Error('read whole'));
    shp.text = () => Promise.reject(new Error('read whole'));
    const { layout } = await resolveDatasetLayout(datasetFilesFromMap(new Map([['a.shp', shp], ['a.prj', new File(['x'], 'a.prj')]])));
    expect(layout.data?.map((d) => d.id)).toEqual(['a']);
    expect(slices).toEqual([[0, 100]]);
  });
});

describe('shapefiles in a folder on disk', () => {
  it('are found from their headers, including one shorter than a header', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zmap-viewer-shp-'));
    try {
      writeFileSync(join(dir, 'a.shp'), points);
      writeFileSync(join(dir, 'a.prj'), 'x');
      writeFileSync(join(dir, 'short.shp'), points.subarray(0, 12));
      const { layout, skipped } = await readLayout(dir);
      expect(layout.data?.map((d) => d.files)).toEqual([['a.shp', 'a.prj']]);
      expect(skipped).toEqual([{ name: 'short.shp', error: expect.stringMatching(/truncated: 12 bytes/) }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('entryDefaults', () => {
  it('lets an entry say whether its layer starts shown', () => {
    const entry = (id: string, visible?: boolean) => ({ id, label: id, type: shapefileMeshType.id, files: ['a.shp'], ...(visible === undefined ? {} : { visible }) });
    const entries = [entry('a'), entry('b', false)];
    expect(entryDefaults(shapefileMeshType, entries[0], entries)).toMatchObject({ visible: true });
    expect(entryDefaults(shapefileMeshType, entries[1], entries)).toMatchObject({ visible: false, color: expect.any(String) });
  });
});
