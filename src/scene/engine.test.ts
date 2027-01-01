/** The engine's framing, with real vtk.js actors and camera but no window or WebGL. */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { gridExtent, HOLE_SCHEMAS } from '@data-exp-lab/formats';
import { createSceneTransform, crsDefinition } from '@data-exp-lab/geo';
import { rowRecord } from '@data-exp-lab/tables';
import { layerTables } from '../data/layerTables';
import { makeSynthetic } from '../../scripts/lib/synthetic.ts';
import { readLayout } from '../../scripts/surfaces.config.ts';
import { dbfBytes as textDbfBytes } from '../data/__fixtures__/dbf';
import { loadDataset, type Fetch } from '../data/dataset';
import { fakeWorkers } from '../data/__fixtures__/meshWorkers';
import { dbfBytes, multipatchShp, shxBytes } from '../data/__fixtures__/shapefileBytes';
import { pointTableType } from '../data/pointTable';
import { PALETTE } from '../data/palette';
import { createShapefileMeshType, shapefileMeshType } from '../data/shapefileMesh';
import { parseRange } from '../data/range';
import { DocumentStore } from '../model/store';
import { emptyDocument } from '../model/document';
import type { LayerData, MeshFeature } from '@data-exp-lab/layers';
import { SceneEngine } from './engine';

vi.mock('@kitware/vtk.js/Rendering/Misc/GenericRenderWindow', async () => {
  const { default: vtkRenderer } = await import('@kitware/vtk.js/Rendering/Core/Renderer');
  const subscribe = () => ({ unsubscribe: () => {} });
  return {
    default: {
      newInstance: () => {
        const renderer = vtkRenderer.newInstance();
        return {
          setContainer: () => {},
          resize: () => {},
          delete: () => {},
          getRenderer: () => renderer,
          getRenderWindow: () => ({ render: () => {} }),
          // Seen from the south, a pixel to 10 units, so that picking has a screen to work on.
          getApiSpecificRenderWindow: () => ({ getSize: () => [800, 600], worldToDisplay: (x: number, _y: number, z: number) => [(x - 400000) / 10, z / 10 + 400, 0] }),
          getInteractor: () => ({ getInteractorStyle: () => ({ onStartInteractionEvent: subscribe, onEndInteractionEvent: subscribe }) }),
        };
      },
    },
  };
});

const BASE = 'test://data/';

const textFetch =
  (read: (path: string) => string | Uint8Array<ArrayBuffer> | undefined, asked: string[] = []): Fetch =>
  async (url) => {
    const path = decodeURIComponent(url.slice(BASE.length));
    asked.push(path);
    const body = url.startsWith(BASE) ? read(path) : undefined;
    return body === undefined ? new Response(null, { status: 404 }) : new Response(body);
  };

async function open(fetch: Fetch, meshType = shapefileMeshType): Promise<SceneEngine> {
  const engine = new SceneEngine({ getBoundingClientRect: () => ({ width: 800, height: 600 }) } as HTMLElement, {
    store: new DocumentStore(emptyDocument()),
    baseUrl: BASE,
    fetch,
    sources: [],
    dataTypes: [pointTableType, meshType],
    holeSchemas: HOLE_SCHEMAS,
    navigation: 'trackball',
  });
  await engine.load();
  return engine;
}

const lonLatCsv = (rows: number[][]): string => ['x,y,z', ...rows.map((r) => r.join(','))].join('\n');

let root: string;

beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  root = mkdtempSync(join(tmpdir(), 'zmap-viewer-engine-'));
  makeSynthetic(root, { nx: 12, ny: 10, spacing: 45000, maxImageSize: 300 });
});

afterAll(() => {
  vi.unstubAllGlobals();
  rmSync(root, { recursive: true, force: true });
});

describe('a dataset with grid surfaces', () => {
  it('is framed on the surfaces alone, as before', async () => {
    const { layout } = await readLayout(root);
    const fetch = textFetch((p) => (p === 'layout.json' ? JSON.stringify(layout) : readFileSync(join(root, p), 'utf8')));
    const grids = (await loadDataset(BASE, fetch)).surfaces;
    const extents = grids.map((s) => gridExtent(s.grid));

    const engine = await open(fetch);
    expect(engine.status.phase).toBe('ready');
    const b = engine.sceneInfo()!.bounds;
    expect(b[0]).toBeGreaterThanOrEqual(Math.min(...extents.map((e) => e[0])));
    expect(b[1]).toBeLessThanOrEqual(Math.max(...extents.map((e) => e[1])));
    expect(b[4]).toBeCloseTo(Math.min(...grids.map((s) => s.zmin)), 0);
    expect(b[5]).toBeCloseTo(Math.max(...grids.map((s) => s.zmax)), 0);
    expect(engine['sceneOrigin']).toEqual([Math.round((b[0] + b[1]) / 2), Math.round((b[2] + b[3]) / 2), 0]);
    expect(engine['dataDomain']).toBeNull();
    engine.dispose();
  });

  it('stands the scale bar at the corner of the data, or where it is put, and labels it on screen', async () => {
    const { layout } = await readLayout(root);
    const fetch = textFetch((p) => (p === 'layout.json' ? JSON.stringify(layout) : readFileSync(join(root, p), 'utf8')));
    const engine = await open(fetch);
    const store = engine['store'];
    expect(engine.scaleBarScreenLabels()).toEqual([]);
    store.set(['scene', 'scaleBar', 'visible'], true, 'ui');
    const b = engine.sceneInfo()!.bounds;
    const bar = engine['scaleBar']!;
    expect(bar.visible).toBe(true);
    expect([bar.current!.x, bar.current!.y]).toEqual([b[0], b[2]]);
    expect(bar.current!.bottom).toBeLessThanOrEqual(b[4]);
    expect(bar.current!.top).toBeGreaterThanOrEqual(b[5]);
    // Seen end on, every label at one spot: the post's thinned to one, both arms kept.
    const grw = engine['grw'];
    const view = grw.getApiSpecificRenderWindow();
    vi.spyOn(grw, 'getApiSpecificRenderWindow').mockReturnValue({ ...view, worldToDisplay: () => [400, 300, 0.5] });
    const labels = engine.scaleBarScreenLabels();
    expect(labels.map((l) => l.kind)).toEqual(['post', 'arm', 'arm']);
    expect(labels[0]).toMatchObject({ x: 400, y: 300 });
    expect(labels[0].text).toMatch(/ ft$/);

    store.set(['scene', 'scaleBar', 'at'], [b[0] + 1000, b[2] + 2000], 'ui');
    expect([bar.current!.x, bar.current!.y]).toEqual([b[0] + 1000, b[2] + 2000]);
    store.set(['scene', 'verticalExaggeration'], 7, 'ui');
    expect(bar.actors[0].getScale()).toEqual([1, 1, 7]);
    store.set(['scene', 'scaleBar', 'visible'], false, 'ui');
    expect(bar.visible).toBe(false);
    expect(engine.scaleBarScreenLabels()).toEqual([]);
    engine.dispose();
  });
});

describe('measuring', () => {
  it('picks points to measure to, and draws and reads out the path the document holds', async () => {
    const { layout } = await readLayout(root);
    const fetch = textFetch((p) => (p === 'layout.json' ? JSON.stringify(layout) : readFileSync(join(root, p), 'utf8')));
    const engine = await open(fetch);
    const s = store(engine);
    const surface = layout.surfaces[0];

    const pick = vi.spyOn(engine, 'pick').mockResolvedValueOnce({ kind: 'surface', layer: surface.id, x: 1, y: 2, z: -30, node: { i: 0, j: 0 }, value: -30 });
    expect(await engine.measurePointAt(5, 5)).toEqual({ at: [1, 2, -30], on: surface.id });
    // Off the data, whatever the depth buffer shows, with the exaggeration undone.
    pick.mockResolvedValueOnce(null);
    vi.spyOn(engine as unknown as { pickWorld(px: number, py: number): Promise<number[] | null> }, 'pickWorld').mockResolvedValueOnce([10, 20, -300 * s.doc.scene.verticalExaggeration]);
    expect(await engine.measurePointAt(5, 5)).toEqual({ at: [10, 20, -300], on: null });

    engine.setMeasuring(true);
    expect(engine.status.measure).toEqual({ active: true, points: [], on: [], rows: [] });
    s.set(['measurement'], { points: [[1000, 2000, -100], [4000, 6000, -1100], [4000, 9000, -1100]], on: [surface.id, null, 'gone'] }, 'ui');
    const m = engine.status.measure;
    expect(m.active).toBe(true);
    expect(m.points).toHaveLength(3);
    expect(m.on).toEqual([surface.label, null, 'gone']);
    const rows = Object.fromEntries(m.rows);
    expect(rows.Segments).toBe('2');
    expect(rows['Elevation change']).toBe('-1,000 ft');
    expect(engine['measureLayer']!.pointCount).toBe(3);

    const grw = engine['grw'];
    const view = grw.getApiSpecificRenderWindow();
    vi.spyOn(grw, 'getApiSpecificRenderWindow').mockReturnValue({ ...view, worldToDisplay: () => [400, 300, 0.5] });
    // Both segments' labels fall on one spot: one is kept.
    expect(engine.sceneLabels().map((l) => l.kind)).toEqual(['measure']);
    expect(engine.measureScreenPath()).toEqual([[400, 300], [400, 300], [400, 300]]);
    s.set(['scene', 'verticalExaggeration'], 3, 'ui');
    expect(engine['measureLayer']!.actors[0].getScale()).toEqual([1, 1, 3]);

    // Turning the tool off keeps the path; undo takes it back out.
    engine.setMeasuring(false);
    expect(engine.status.measure.points).toHaveLength(3);
    s.undo();
    s.undo();
    expect(s.doc.measurement.points).toEqual([]);
    expect(engine.status.measure).toEqual({ active: false, points: [], on: [], rows: [] });
    expect(engine['measureLayer']!.pointCount).toBe(0);
    expect(engine.measureScreenPath()).toBeNull();
    engine.dispose();
  });
});

const store = (engine: SceneEngine) => engine['store'];

describe('a dataset with no grid surfaces', () => {
  const layout = {
    crs: 'EPSG:26916',
    surfaces: [],
    data: [
      { id: 'near', label: 'Near', type: 'point-table', files: ['near.csv'] },
      { id: 'deep', label: 'Deep', type: 'point-table', files: ['deep.csv'], frame: false },
    ],
  };
  const files: Record<string, string> = {
    'layout.json': JSON.stringify(layout),
    'near.csv': lonLatCsv([
      [400000, 4400000, -100],
      [402000, 4404000, 300],
    ]),
    'deep.csv': lonLatCsv([[900000, 4900000, -50000]]),
  };

  it('opens framed on its data, reading each file once', async () => {
    const asked: string[] = [];
    const engine = await open(textFetch((p) => files[p], asked));
    expect(engine.status.error).toBe('');
    expect(engine.status.phase).toBe('ready');
    expect(engine.sceneInfo()!.bounds).toEqual([400000, 402000, 4400000, 4404000, -100, 300]);
    expect(engine['sceneOrigin']).toEqual([401000, 4402000, 0]);
    expect(engine.status.legend.range).toEqual([-100, 300]);
    expect(engine.status.drapeTargets.map((t) => t.label)).toEqual(['Flat, top of data']);

    await vi.waitFor(() => expect(engine.status.layers.filter((l) => l.kind === 'points').map((l) => l.data)).toEqual(['ready', 'ready']));
    expect(asked.filter((p) => p === 'near.csv')).toHaveLength(1);
    // Layers that load later leave the domain, and so a saved camera, where it was.
    expect(engine.sceneInfo()!.bounds).toEqual([400000, 402000, 4400000, 4404000, -100, 300]);
    const camera = engine.snapshot().camera!;
    camera.focalPoint.forEach((v) => expect(v).toBeCloseTo(0));
    expect(engine.viewFootprint()).not.toBeNull();
    engine.dispose();
  });

  it('says so when nothing gives an extent', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const engine = await open(textFetch((p) => (p === 'layout.json' ? JSON.stringify({ ...layout, data: [layout.data[1]] }) : files[p])));
    expect(engine.status.phase).toBe('error');
    expect(engine.status.error).toMatch(/nothing to frame the scene on/);
    error.mockRestore();
    engine.dispose();
  });
});

describe('an empty scene', () => {
  const files: Record<string, string> = { 'layout.json': JSON.stringify({ crs: 'EPSG:26916', surfaces: [] }) };

  it('opens with nothing in it, and frames itself on the first data put in', async () => {
    const engine = await open(textFetch((p) => files[p]));
    expect(engine.status.error).toBe('');
    expect(engine.status.phase).toBe('ready');
    expect(engine.status.extent).toBeNull();
    expect(engine.sceneInfo()).toBeNull();
    expect(engine.snapshot().camera).toBeNull();
    // A scale bar asked for waits for something to measure.
    store(engine).set(['scene', 'scaleBar'], { visible: true, at: null }, 'ui');
    expect(engine.scaleBarScreenLabels()).toEqual([]);

    const grid = { nx: 3, ny: 2, xmin: 400000, ymin: 4400000, dx: 1000, dy: 2000, values: Float32Array.of(-100, -50, NaN, 0, 20, 300) };
    engine.putLayer({ id: 'top', label: 'Top', kind: 'surface', color: '#336699' }, { kind: 'surface', grid });
    expect(engine.sceneInfo()!.bounds).toEqual([400000, 402000, 4400000, 4402000, -100, 300]);
    expect(engine['sceneOrigin']).toEqual([401000, 4401000, 0]);
    expect(engine.status.extent).not.toBeNull();
    expect(engine.status.legend.range).toEqual([-100, 300]);
    expect(engine['scaleBar']!.current).not.toBeNull();
    await vi.waitFor(() => expect(engine.snapshot().camera).not.toBeNull());

    // The next data leaves the frame, and so a saved camera, where it was.
    engine.putLayer({ id: 'far', label: 'Far', kind: 'surface', color: '#993366' }, { kind: 'surface', grid: { ...grid, xmin: 900000 } });
    expect(engine.sceneInfo()!.bounds).toEqual([400000, 402000, 4400000, 4402000, -100, 300]);
    engine.dispose();
  });

  it('frames itself on holes put in, from collar to total depth', async () => {
    const engine = await open(textFetch((p) => files[p]));
    const text = 'hole_id,x,y,elevation,total_depth\nA,400000,4400000,600,1000\nB,402000,4403000,550,200\n';
    const { summary } = engine.putHoleFiles('wells', 'Wells', [{ name: 'collars.csv', text }], null, 'EPSG:26916');
    expect(summary).toMatch(/2 holes/);
    await vi.waitFor(() => expect(engine.sceneInfo()).not.toBeNull());
    const b = engine.sceneInfo()!.bounds;
    [400000, 402000, 4400000, 4403000, -400, 600].forEach((v, i) => expect(b[i]).toBeCloseTo(v, 0));
    engine.dispose();
  });

  it('is not framed on the bundled state and county lines', async () => {
    const engine = await open(textFetch((p) => files[p]));
    const entry = engine['entries'].get('county-lines') ?? [...engine['entries'].values()].find((e) => e.info.origin === 'bundled')!;
    engine['setLayerData'](entry, { kind: 'lines', lines: [[[400000, 4400000], [401000, 4401000]]], coordinates: 'scene' });
    expect(engine.sceneInfo()).toBeNull();
    engine.dispose();
  });
});

describe('a mesh put in', () => {
  it('draws, colors and offers its features', async () => {
    const files: Record<string, string> = {
      'layout.json': JSON.stringify({ crs: 'EPSG:26916', surfaces: [], data: [{ id: 'near', label: 'Near', type: 'point-table', files: ['near.csv'] }] }),
      'near.csv': lonLatCsv([
        [400000, 4400000, -100],
        [402000, 4404000, 300],
      ]),
    };
    const engine = await open(textFetch((p) => files[p]));
    const mesh = (z: number): MeshFeature['mesh'] => ({ origin: [401000, 4402000, z], positions: Float32Array.of(0, 0, 0, 500, 0, 0, 0, 500, 40), indices: Uint32Array.of(0, 1, 2) });
    const data: LayerData = {
      kind: 'mesh',
      features: [{ row: 0, mesh: mesh(-200) }, { row: 2, mesh: mesh(0) }],
      table: { rows: 3, columns: [{ name: 'unit', type: 'category', codes: Int32Array.of(0, 1, 1), categories: ['Granite', 'Basalt'] }] },
    };
    engine.putLayer({ id: 'bodies', label: 'Bodies', kind: 'mesh' }, data);

    const layer = engine.status.layers.find((l) => l.id === 'bodies')!;
    expect(layer.data).toBe('ready');
    expect(layer.mesh).toMatchObject({ features: 2, triangles: 2, zRange: [-200, 40], legend: null, categories: null });
    expect(engine.layerData('bodies')).toEqual(data);
    expect(engine.layerExtents().find((e) => e.id === 'bodies')!.box).toEqual([401000, 401500, 4402000, 4402500]);
    expect(engine['grw'].getRenderer().getActors()).toHaveLength(engine['entries'].get('bodies')!.view!.actors.length + 1);

    engine['store'].apply([{ path: ['layers', 'bodies', 'colorMode'], value: 'property' }, { path: ['layers', 'bodies', 'property'], value: 'unit' }], 'test');
    expect(engine.status.layers.find((l) => l.id === 'bodies')!.mesh!.categories).toEqual([
      { name: 'Basalt', color: expect.any(String) },
      { name: 'Granite', color: expect.any(String) },
    ]);
    engine['store'].apply([{ path: ['layers', 'bodies', 'colorMode'], value: 'elevation' }], 'test');
    expect(engine.status.layers.find((l) => l.id === 'bodies')!.mesh!.legend!.range).toEqual([-200, 40]);

    engine.removeLayer('bodies');
    expect(engine['grw'].getRenderer().getActors()).toHaveLength(1);
    engine.dispose();
  });
});

describe('a multipatch shapefile split into layers', () => {
  it('is framed by its header, read once for every layer, and starts with their settings', async () => {
    const data = (id: string, options: object) => ({ id, label: id, type: 'shapefile-mesh', files: ['f.shp', 'f.dbf'], options });
    const files: Record<string, string | Uint8Array<ArrayBuffer>> = {
      'layout.json': JSON.stringify({
        crs: 'EPSG:26916',
        surfaces: [],
        data: [data('a', { where: { NAME: 'a' }, color: '#112233' }), data('b', { where: { NAME: 'b' } }), data('c', { colorBy: 'NAME' })],
      }),
      'f.shp': multipatchShp(
        [0, 1].map((k) => [{ type: 6, points: [[400000 + 100 * k, 4400000, -10], [400050 + 100 * k, 4400000, 0], [400000 + 100 * k, 4400050, 20]] }]),
      ) as Uint8Array<ArrayBuffer>,
      'f.dbf': dbfBytes([['NAME', 'C', 4]], [['a'], ['b']]) as Uint8Array<ArrayBuffer>,
    };
    const asked: string[] = [];
    const engine = await open(textFetch((p) => files[p], asked));
    expect(engine.status.error).toBe('');
    expect(engine.sceneInfo()!.bounds).toEqual([400000, 400150, 4400000, 4400050, -10, 20]);
    await vi.waitFor(() => expect(engine.status.layers.filter((l) => l.kind === 'mesh').map((l) => l.data)).toEqual(['ready', 'ready', 'ready']));
    // Once for the header that frames the scene, and once for all three layers.
    expect(asked.filter((p) => p === 'f.shp')).toHaveLength(2);
    expect(asked.filter((p) => p === 'f.dbf')).toHaveLength(1);
    const { layers } = engine['store'].doc;
    expect(layers.a).toMatchObject({ visible: true, color: '#112233', colorMode: 'color' });
    expect(layers.b).toMatchObject({ color: PALETTE[1] });
    expect(layers.c).toMatchObject({ colorMode: 'property', property: 'NAME' });
    expect(engine.dataRecord('b', 0)).toEqual({ NAME: 'b' });
    engine.dispose();
  });
});

describe('a multipatch shapefile read feature by feature', () => {
  const shp = multipatchShp(
    [0, 1, 2].map((k) => [{ type: 6, points: [[400000 + 100 * k, 4400000, -10], [400050 + 100 * k, 4400000, 0], [400000 + 100 * k, 4400050, 20]] }]),
  ) as Uint8Array<ArrayBuffer>;
  const files: Record<string, string | Uint8Array<ArrayBuffer>> = {
    'layout.json': JSON.stringify({
      crs: 'EPSG:26916',
      surfaces: [],
      data: [{ id: 'faults', label: 'Faults', type: 'shapefile-mesh', files: ['f.shp', 'f.shx', 'f.dbf'], options: { simplify: 50 } }],
    }),
    'f.shp': shp,
    'f.shx': shxBytes(shp) as Uint8Array<ArrayBuffer>,
    'f.dbf': dbfBytes([['NAME', 'C', 4]], [['a'], ['b'], ['c']]) as Uint8Array<ArrayBuffer>,
  };

  it('stops while hidden, reads the rest when shown, and frames all of it from the start', async () => {
    let records = 0;
    let release = (): void => {};
    /** Holds the second record's request until the test lets it go. */
    const held = new Promise<void>((resolve) => (release = resolve));
    const fetch: Fetch = async (url, init) => {
      const body = files[url.slice(BASE.length)];
      if (body === undefined) return new Response(null, { status: 404 });
      const range = typeof body === 'string' ? null : parseRange(init?.headers?.Range, body.length);
      if (typeof body === 'string' || range === null || range === 'unsatisfiable') return new Response(body);
      if (range.start >= 100 && ++records === 2) await held;
      return new Response(body.slice(range.start, range.end + 1), { status: 206, headers: { 'content-range': `bytes ${range.start}-${range.end}/${body.length}` } });
    };
    const type = createShapefileMeshType({ createWorker: fakeWorkers().createWorker, workers: 1, maxBytesInFlight: 1, rangeBytes: 1 });
    const engine = await open(fetch, type);
    const layer = () => engine.status.layers.find((l) => l.id === 'faults')!;
    const show = (visible: boolean) => engine['store'].apply([{ path: ['layers', 'faults', 'visible'], value: visible }], 'test');
    const actors = () => engine['grw'].getRenderer().getActors().length;

    await vi.waitFor(() => expect(layer().progress).toEqual({ done: 1, total: 3, active: true }));
    expect(engine.dataTable('faults')!.rows).toBe(3);
    expect(layer().mesh).toMatchObject({ features: 1, zRange: [-10, 20] });
    expect(engine.layerExtents()[0].box).toEqual([400000, 400250, 4400000, 4400050]);
    expect(actors()).toBe(1);

    show(false);
    expect(layer().progress).toEqual({ done: 1, total: 3, active: false });
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(layer().mesh!.features).toBe(1);

    show(true);
    await vi.waitFor(() => expect(layer().progress).toEqual({ done: 3, total: 3, active: false }));
    expect(layer().mesh!.features).toBe(3);
    expect(actors()).toBe(3);
    // One record before hiding, one aborted, and the two still missing.
    expect(records).toBe(4);
    expect([0, 1, 2].map((i) => engine.dataRecord('faults', i)!.NAME).sort()).toEqual(['a', 'b', 'c']);
    engine.dispose();
  });
});

describe('filtering and full detail of a simplified mesh layer', () => {
  /** A flat sheet of 4 by 4 squares, which simplifies to fewer than its 32 triangles. */
  const sheet = (x: number) => {
    const at = (i: number, j: number): [number, number, number] => [x + 10 * i, 4400000 + 10 * j, -10];
    const points: [number, number, number][] = [];
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) points.push(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j), at(i + 1, j + 1), at(i, j + 1));
    }
    return [{ type: 6, points }];
  };
  const shp = multipatchShp([0, 1, 2].map((k) => sheet(400000 + 100 * k))) as Uint8Array<ArrayBuffer>;
  const files: Record<string, string | Uint8Array<ArrayBuffer>> = {
    'layout.json': JSON.stringify({
      crs: 'EPSG:26916',
      surfaces: [],
      data: [{ id: 'faults', label: 'Faults', type: 'shapefile-mesh', files: ['f.shp', 'f.shx', 'f.dbf'], options: { simplify: 1 } }],
    }),
    'f.shp': shp,
    'f.shx': shxBytes(shp) as Uint8Array<ArrayBuffer>,
    'f.dbf': dbfBytes([['NAME', 'C', 4]], [['a'], ['b'], ['c']]) as Uint8Array<ArrayBuffer>,
  };

  async function scene() {
    const control = { fail: false, hold: null as Promise<void> | null };
    const fetch: Fetch = async (url, init) => {
      const body = files[url.slice(BASE.length)];
      if (body === undefined) return new Response(null, { status: 404 });
      const range = typeof body === 'string' ? null : parseRange(init?.headers?.Range, body.length);
      if (typeof body === 'string' || range === null || range === 'unsatisfiable') return new Response(body);
      if (range.start >= 100) {
        if (control.fail) return new Response(null, { status: 500 });
        await control.hold;
      }
      return new Response(body.slice(range.start, range.end + 1), { status: 206, headers: { 'content-range': `bytes ${range.start}-${range.end}/${body.length}` } });
    };
    const type = createShapefileMeshType({ createWorker: fakeWorkers().createWorker, workers: 1, rangeBytes: 1 });
    const engine = await open(fetch, type);
    const layer = () => engine.status.layers.find((l) => l.id === 'faults')!;
    const set = (key: string, value: unknown) => engine['store'].apply([{ path: ['layers', 'faults', key], value }], 'test');
    const visible = () => engine['grw'].getRenderer().getActors().map((a) => a.getVisibility()).filter(Boolean).length;
    const read = () => vi.waitFor(() => expect(layer().progress).toEqual({ done: 3, total: 3, active: false }));
    return { engine, control, layer, set, visible, read };
  }
  const only = (...values: string[]) => [{ property: 'NAME', values }];

  it('applies the filter to features that arrive after it', async () => {
    const { engine, control, layer, set, visible, read } = await scene();
    let release = (): void => {};
    control.hold = new Promise((resolve) => (release = resolve));
    set('filter', only('b'));
    release();
    await read();
    expect(layer().mesh).toMatchObject({ features: 3, shown: 1, unknownFilter: [] });
    expect(visible()).toBe(1);
    set('filter', [{ property: 'GONE', values: ['b'] }]);
    expect(layer().mesh).toMatchObject({ shown: 3, unknownFilter: ['GONE'] });
    expect(visible()).toBe(3);
    engine.dispose();
  });

  it('replaces the picked feature with the published one and puts it back', async () => {
    const { engine, layer, read } = await scene();
    await read();
    const simplified = layer().mesh!.triangles;
    engine.selectFeature({ layer: 'faults', row: 1 });
    expect(engine.status.picked).toEqual({ layer: 'faults', row: 1, detail: 'simplified', error: '' });
    expect(engine.featureRecord('faults', 1)).toEqual({ NAME: 'b' });
    const done = engine.showFullDetail('faults', 1);
    expect(engine.status.picked!.detail).toBe('loading');
    await done;
    expect(engine.status.picked!.detail).toBe('full');
    expect(layer().mesh!.triangles).toBeGreaterThan(simplified);
    expect(engine['grw'].getRenderer().getActors()).toHaveLength(3);
    engine.showSimplified('faults', 1);
    expect(engine.status.picked!.detail).toBe('simplified');
    expect(layer().mesh!.triangles).toBe(simplified);
    expect(engine['grw'].getRenderer().getActors()).toHaveLength(3);
    engine.dispose();
  });

  it('keeps the simplified mesh when the request fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { engine, control, layer, read } = await scene();
    await read();
    const simplified = layer().mesh!.triangles;
    engine.selectFeature({ layer: 'faults', row: 0 });
    control.fail = true;
    await engine.showFullDetail('faults', 0);
    expect(engine.status.picked).toMatchObject({ detail: 'simplified', error: 'HTTP 500' });
    expect(layer().mesh!.triangles).toBe(simplified);
    warn.mockRestore();
    engine.dispose();
  });

  it.each([
    ['the layer is hidden', 'visible', false],
    ['the feature is filtered out', 'filter', only('b')],
  ])('cancels a request and drops the pick when %s', async (_name, key, value) => {
    const { engine, control, layer, set, read } = await scene();
    await read();
    const simplified = layer().mesh!.triangles;
    engine.selectFeature({ layer: 'faults', row: 0 });
    let release = (): void => {};
    control.hold = new Promise((resolve) => (release = resolve));
    const done = engine.showFullDetail('faults', 0);
    set(key, value);
    expect(engine.status.picked).toBeNull();
    release();
    await done;
    expect(layer().mesh!.triangles).toBe(simplified);
    expect(engine['detail'].state('faults', 0)).toBe('simplified');
    engine.dispose();
  });
});

describe('angled holes', () => {
  const crs = 'EPSG:26916';

  async function openAngled(): Promise<{ engine: SceneEngine; collar: [number, number] }> {
    const transform = await createSceneTransform(crsDefinition(crs));
    const [lon, lat] = transform.sceneToLonLat(401000, 4402000);
    const files: Record<string, string> = {
      'layout.json': JSON.stringify({ crs, surfaces: [], holes: [{ id: 'h', label: 'Holes', files: ['c.csv', 's.csv', 'u.csv'] }] }),
      'c.csv': `hole,lat,lon,elevation\nA,${lat},${lon},0\n`,
      // East at 45 degrees throughout.
      's.csv': 'hole,depth,azimuth,inclination\nA,0,90,-45\n',
      'u.csv': 'hole,from,to,unit\nA,0,3000,clay\nA,0,10,till\n',
    };
    const engine = await open(textFetch((p) => files[p]));
    expect(engine.status.error).toBe('');
    await vi.waitFor(() => expect(engine.status.layers.find((l) => l.id === 'h:A')!.data).toBe('ready'));
    return { engine, collar: [401000, 4402000] };
  }

  const drop = 3000 * Math.SQRT1_2;
  const reach = drop * 0.3048;

  it('are framed, mapped, picked and tabled along their paths', async () => {
    const { engine, collar } = await openAngled();
    const [x, y] = collar;

    const bounds = engine.sceneInfo()!.bounds;
    expect(bounds[0]).toBeCloseTo(x, 1);
    expect(bounds[1]).toBeCloseTo(x + reach, 1);
    expect(bounds[4]).toBeCloseTo(-drop);

    const [extent] = engine.layerExtents();
    expect(extent.box[1] - extent.box[0]).toBeCloseTo(reach, 1);
    expect(extent.line).toHaveLength(2);

    // Near the bottom, far from the collar on screen.
    const ve = engine['store'].doc.scene.verticalExaggeration;
    const screen = (dx: number, z: number): [number, number] => [(x + dx - 400000) / 10, 600 - ((z * ve) / 10 + 400)];
    expect(engine.pickHole(...screen(0.9 * reach, -0.9 * drop))).toBe('h:A');
    expect(engine.pickHole(...screen(0, -0.9 * drop))).toBeNull();

    const jump = vi.spyOn(engine['motion'], 'jumpTo').mockImplementation(() => {});
    engine.frameLayers(['h:A']);
    const [{ focalPoint }] = jump.mock.calls[0];
    expect(focalPoint[0]).toBeCloseTo(x + reach / 2, 0);
    expect(focalPoint[1]).toBeCloseTo(y, 0);
    expect(focalPoint[2]).toBeCloseTo((-drop * ve) / 2, 0);

    const table = layerTables(engine.tableSource()).find((t) => t.name === 'h_lithology')!.table();
    const row = rowRecord(table, 1);
    expect(row.x).toBeCloseTo(x, 1);
    expect(row.y).toBeCloseTo(y, 1);
    expect(row.z_from).toBeCloseTo(0);
    expect(row.z_to).toBeCloseTo(-drop);
    engine.dispose();
  });
});

describe('a dataset with a dBASE hole set', () => {
  const utm = (zone: number): string => `+proj=utm +zone=${zone} +datum=WGS84 +units=m +no_defs`;
  const HEADER = ['HoleID', 'FromFt', 'ToFt', 'Azimuth', 'Inclinatio', 'TopElevati', 'Easting', 'Northing'];
  const GEOSTORM = ['api', 'fmtop', 'fmbase', 'a', 'b', 'ELEV_FT', 'UTM_X', 'UTM_Y'];
  const ROWS = [['A', '0', '100', '90', '-45', '600', '500000', '4400000']];

  /** The CRS the set was read in, and the hole's longitude. */
  async function placed(set: { crs?: string }, prj: string | null, header = HEADER): Promise<[string | null | undefined, number]> {
    const layout = {
      crs: utm(16),
      surfaces: [],
      holes: [{ id: 'h', label: 'H', files: ['h.dbf', ...(prj ? ['h.prj'] : [])], ...set }],
    };
    const contents: Record<string, string | Uint8Array> = { 'layout.json': JSON.stringify(layout), 'h.dbf': textDbfBytes(header, ROWS) };
    if (prj) contents['h.prj'] = prj;
    const engine = await open(async (url) => {
      const body = contents[url.slice(BASE.length)];
      return body === undefined ? new Response(null, { status: 404 }) : new Response(body as BodyInit);
    });
    const crs = engine.status.layers.find((l) => l.id === 'h:A')?.hole?.crs;
    const [{ hole }] = engine.holes();
    engine.dispose();
    return [crs, hole.lon];
  }

  it("reads x and y in the layout's crs, else the .prj, else the schema's, else the scene's", async () => {
    // A UTM zone's central meridian is at easting 500000.
    expect(await placed({ crs: utm(14) }, utm(15))).toEqual([utm(14), expect.closeTo(-99)]);
    expect(await placed({}, utm(15))).toEqual([utm(15), expect.closeTo(-93)]);
    expect(await placed({}, utm(15), GEOSTORM)).toEqual([utm(15), expect.closeTo(-93)]);
    expect((await placed({}, null, GEOSTORM))[0]).toBe('EPSG:26916');
    expect(await placed({}, null)).toEqual([utm(16), expect.closeTo(-87)]);
  });
});
