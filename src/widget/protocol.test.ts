import { describe, expect, it, vi } from 'vitest';
import { documentFor } from '../model/document';
import { DocumentStore } from '../model/store';
import { bindStore, KERNEL, PROTOCOL_VERSION, type LayerAccess, type ToKernel, type WidgetModel } from './protocol';
import { PART_BYTES, type WireLayer } from './layers';

function fakeModel() {
  const sent: ToKernel[] = [];
  const sentBuffers: (ArrayBuffer[] | undefined)[] = [];
  let handler: ((msg: unknown, buffers: DataView[]) => void) | null = null;
  const model: WidgetModel = {
    send: (m, _callbacks, buffers) => {
      sent.push(m);
      sentBuffers.push(buffers);
    },
    on: (_e, h) => (handler = h),
    off: () => (handler = null),
  };
  return { model, sent, sentBuffers, receive: (msg: unknown, buffers: DataView[] = []) => handler?.(msg, buffers), attached: () => handler !== null };
}

const target = {
  layers: [
    { id: 'a', kind: 'surface' as const },
    { id: 'b', kind: 'surface' as const },
  ],
  remote: [{ id: 'dem', defaultSettings: { resolution: 1 } }],
};

function setup(layers?: LayerAccess) {
  const store = new DocumentStore();
  const m = fakeModel();
  const onFiles = vi.fn();
  const unbind = bindStore(store, m.model, { onFiles, layers });
  const load = () => store.replace(documentFor(target).doc, 'load');
  return { store, ...m, onFiles, unbind, load };
}

describe('bindStore', () => {
  it('announces itself, and hands the dataset files over', () => {
    const s = setup();
    expect(s.sent[0]).toEqual({ type: 'ready', protocol: PROTOCOL_VERSION });
    const bytes = new TextEncoder().encode('hello');
    s.receive({ type: 'files', names: ['layout.json', 'x.prj'], view: null }, [new DataView(bytes.buffer), new DataView(bytes.buffer)]);
    const [files, view] = s.onFiles.mock.calls[0];
    expect([...files.keys()]).toEqual(['layout.json', 'x.prj']);
    expect(view).toBeUndefined();
  });

  it('sends the loaded document whole, then changes made here', () => {
    const s = setup();
    s.load();
    expect(s.sent.at(-1)).toEqual({ type: 'snapshot', doc: s.store.doc });
    s.store.set(['layers', 'a', 'opacity'], 0.5, 'ui');
    expect(s.sent.at(-1)).toEqual({ type: 'changes', changes: [{ path: ['layers', 'a', 'opacity'], value: 0.5 }] });
  });

  it('applies changes from Python without echoing them', () => {
    const s = setup();
    s.load();
    const before = s.sent.length;
    s.receive({ type: 'changes', changes: [{ path: ['scene', 'verticalExaggeration'], value: 40 }] });
    expect(s.store.doc.scene.verticalExaggeration).toBe(40);
    expect(s.sent.length).toBe(before);
  });

  it('hands a view from Python to the scene, which fits it, and sends the result back whole', () => {
    const openView = vi.fn<LayerAccess['openView']>();
    const s = setup({ get: () => null, put: vi.fn(), remove: vi.fn(), openView });
    s.load();
    const view = documentFor({ layers: [{ id: 'a', kind: 'surface' }, { id: 'gone', kind: 'surface' }], remote: [] }).doc;
    s.receive({ type: 'view', doc: view });
    expect(openView).toHaveBeenCalledWith(view);
    s.store.replace(documentFor(target, view).doc, KERNEL);
    expect(s.sent.at(-1)).toEqual({ type: 'snapshot', doc: s.store.doc });
  });

  it('reports invalid messages and resends its document so Python can catch up', () => {
    const s = setup();
    s.load();
    s.receive({ type: 'changes', changes: [{ path: ['scene', 'verticalExaggeration'], value: 1e9 }] });
    expect(s.sent.at(-2)).toMatchObject({ type: 'error' });
    expect(s.sent.at(-1)).toEqual({ type: 'snapshot', doc: s.store.doc });
    expect(s.store.doc.scene.verticalExaggeration).toBe(25);
    s.receive({ type: 'view', doc: { v: 0 } });
    expect(s.sent.at(-2)).toMatchObject({ type: 'error' });
  });

  it('refuses changes before the dataset has loaded', () => {
    const s = setup();
    s.receive({ type: 'changes', changes: [{ path: ['scene', 'verticalExaggeration'], value: 40 }] });
    expect(s.sent.at(-1)).toMatchObject({ type: 'error', message: expect.stringMatching(/not loaded/) });
  });

  it('ignores messages that are not objects, and detaches', () => {
    const s = setup();
    s.receive('nonsense');
    s.receive(null);
    expect(s.sent).toHaveLength(1);
    s.unbind();
    expect(s.attached()).toBe(false);
    s.store.replace(documentFor(target).doc, KERNEL);
    expect(s.sent).toHaveLength(1);
  });
});

describe('layers', () => {
  const surface: WireLayer = {
    kind: 'surface',
    id: 'a',
    label: 'A',
    color: '#112233',
    grid: { nx: 2, ny: 2, xmin: 0, ymin: 0, dx: 1, dy: 1 },
    values: Float32Array.of(1, 2, 3, NaN),
  };
  const access = (data: WireLayer | null) => ({
    get: (id: string) => (data && id === data.id ? data : null),
    put: vi.fn<LayerAccess['put']>(),
    remove: vi.fn<LayerAccess['remove']>(),
    openView: vi.fn<LayerAccess['openView']>(),
  });

  it('answers a request with the layer, tagged with the request and the view', () => {
    const s = setup(access(surface));
    s.receive({ type: 'get', request: 7, id: 'a' });
    const reply = s.sent.at(-1) as Record<string, unknown>;
    expect(reply).toMatchObject({ type: 'layer', request: 7, part: 0, parts: 1, kind: 'surface', id: 'a', dtype: 'float32', grid: surface.grid });
    expect(typeof reply.view).toBe('string');
    expect(reply).not.toHaveProperty('values');
    expect(Array.from(new Float32Array(s.sentBuffers.at(-1)![0]))).toEqual([1, 2, 3, NaN]);
  });

  it('sends lines as float64 x, y pairs with a count per line', () => {
    const lines: WireLayer = { kind: 'lines', id: 'l', label: 'L', counts: [2, 3], values: Float64Array.of(0, 0, 1, 1, 5, 5, 6, 6, 7, 7) };
    const s = setup(access(lines));
    s.receive({ type: 'get', request: 2, id: 'l' });
    expect(s.sent.at(-1)).toMatchObject({ kind: 'lines', counts: [2, 3], dtype: 'float64' });
    expect(Array.from(new Float64Array(s.sentBuffers.at(-1)![0]))).toEqual([0, 0, 1, 1, 5, 5, 6, 6, 7, 7]);
  });

  it('says why when there is no such layer', () => {
    const s = setup(access(null));
    s.receive({ type: 'get', request: 3, id: 'dem' });
    expect(s.sent.at(-1)).toMatchObject({ type: 'layer', request: 3, error: expect.stringContaining('dem') });
  });

  it('splits large layers into parts Python can join', () => {
    const n = Math.ceil((2.5 * PART_BYTES) / 4);
    const big: WireLayer = { ...surface, kind: 'surface', grid: { ...surface.grid, nx: n, ny: 1 }, values: Float32Array.from({ length: n }, (_, i) => i) };
    const s = setup(access(big));
    s.receive({ type: 'get', request: 1, id: 'a' });
    const parts = s.sent.slice(-3) as Record<string, unknown>[];
    expect(parts.map((p) => [p.part, p.parts])).toEqual([[0, 3], [1, 3], [2, 3]]);
    const joined = new Uint8Array(s.sentBuffers.slice(-3).flatMap((b) => [...new Uint8Array(b![0])]));
    expect(new Float32Array(joined.buffer)).toEqual(big.values);
  });

  it('puts surfaces and removes layers, refusing bad ones', () => {
    const a = access(null);
    const s = setup(a);
    s.load();
    const values = Float32Array.of(1, 2, 3, Infinity);
    const grid = { nx: 2, ny: 2, xmin: 10, ymin: 20, dx: 5, dy: 5 };
    const layer = { id: 'new', label: 'New', kind: 'surface', color: '#abcdef' };
    s.receive({ type: 'putLayer', layer, grid }, [new DataView(values.buffer)]);
    expect(a.put).toHaveBeenCalledTimes(1);
    const [info, data] = a.put.mock.calls[0];
    expect(info).toEqual(layer);
    expect(data).toMatchObject({ kind: 'surface', grid: { nx: 2, ny: 2, xmin: 10, ymin: 20 } });
    expect(Number.isNaN((data as { grid: { values: Float32Array } }).grid.values[3])).toBe(true);

    s.receive({ type: 'putLayer', layer: { ...layer, id: '../x' }, grid }, [new DataView(values.buffer)]);
    s.receive({ type: 'putLayer', layer, grid }, [new DataView(new ArrayBuffer(8))]);
    s.receive({ type: 'putLayer', layer, grid: { ...grid, nx: 1e5, ny: 1e5 } }, []);
    s.receive({ type: 'putLayer', layer: { ...layer, kind: 'image' }, grid }, [new DataView(values.buffer)]);
    s.receive({ type: 'putLayer', layer, grid }, [new DataView(Float32Array.of(NaN, NaN, NaN, NaN).buffer)]);
    expect(a.put).toHaveBeenCalledTimes(1);
    expect(s.sent.filter((m) => m.type === 'error')).toHaveLength(5);

    s.receive({ type: 'removeLayer', id: 'new' });
    expect(a.remove).toHaveBeenCalledWith('new');
  });

  it('puts points, with their elevations, and checks the counts', () => {
    const a = access(null);
    const s = setup(a);
    s.load();
    const positions = Float32Array.of(0, 0, 0, 1, 1, 1);
    const elevations = Float32Array.of(500, 510);
    const msg = { type: 'putLayer', layer: { id: 'p', label: 'P', kind: 'points' }, origin: [100, 200, 0], count: 2 };
    s.receive(msg, [new DataView(positions.buffer), new DataView(elevations.buffer)]);
    expect(a.put.mock.calls[0][1]).toMatchObject({ kind: 'points', points: { origin: [100, 200, 0], positions, elevations } });
    s.receive({ ...msg, count: 3 }, [new DataView(positions.buffer), new DataView(elevations.buffer)]);
    s.receive({ ...msg, origin: [1, 2] }, [new DataView(positions.buffer), new DataView(elevations.buffer)]);
    expect(a.put).toHaveBeenCalledTimes(1);
  });

  it('puts lines in lon/lat or scene coordinates', () => {
    const a = access(null);
    const s = setup(a);
    s.load();
    const xy = Float64Array.of(-88, 40, -88.1, 40.1, -88.2, 40, -88, 40.2, -88.3, 40.3);
    const msg = { type: 'putLayer', layer: { id: 'faults', label: 'Faults', kind: 'lines' }, coordinates: 'lonlat', counts: [2, 3] };
    s.receive(msg, [new DataView(xy.buffer)]);
    expect(a.put.mock.calls[0][1]).toEqual({
      kind: 'lines',
      coordinates: 'lonlat',
      lines: [
        [[-88, 40], [-88.1, 40.1]],
        [[-88.2, 40], [-88, 40.2], [-88.3, 40.3]],
      ],
    });
    s.receive({ ...msg, counts: [1, 4] }, [new DataView(xy.buffer)]);
    s.receive({ ...msg, coordinates: 'utm' }, [new DataView(xy.buffer)]);
    s.receive({ ...msg, counts: [2, 2] }, [new DataView(xy.buffer)]);
    expect(a.put).toHaveBeenCalledTimes(1);
  });
});
