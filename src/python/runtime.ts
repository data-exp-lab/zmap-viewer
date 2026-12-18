/**
 * Python in the page, for the viewer's Python panel: Pyodide on the main thread, so scripts read
 * the scene's arrays and the scene reads their results without a worker's extra copies.
 *
 * Loaded on first use. The loader is the npm package; the interpreter and packages come from the
 * Pyodide CDN at the same version.
 */
import type { PyodideAPI } from 'pyodide';
import type { PyBuffer, PyProxy } from 'pyodide/ffi';
import { checkedGrid } from '@data-exp-lab/formats';
import type { SceneEngine } from '../scene/engine';
import { layerTables, type LayerTable } from '../data/layerTables';
import viewerSource from './viewer.py?raw';

const PALETTE = ['#4e79a7', '#76b7b2', '#59a14f', '#edc948', '#f28e2b', '#e15759', '#b07aa1', '#9c755f'];
const HOME = '/home/pyodide';
const ID = /^[a-z0-9_]+$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;

/** The engine scripts act on; the scene sets it, and it changes when a dataset reloads. */
let currentEngine: () => SceneEngine | null = () => null;

function engine(): SceneEngine {
  const e = currentEngine();
  if (!e || e.status.phase !== 'ready') throw new Error('the scene has not loaded');
  return e;
}

/** Every layer's tables: the same rows SQL sees. */
function tablesNow(): LayerTable[] {
  const e = engine();
  return layerTables({ layers: e.status.layers, dataTable: (id) => e.dataTable(id), layerData: (id) => e.layerData(id), transform: e.sceneTransform });
}

/** What `viewer.py` imports as `_zmap_bridge`. Values cross once: into Python in get(), out in put(). */
const bridge = {
  surfaces: () => engine().status.layers.filter((l) => l.kind === 'surface').map(({ id, label }) => ({ id, label })),
  remote_layers: () => engine().status.layers.filter((l) => l.origin === 'remote' && engine().layerData(l.id)).map((l) => l.id),
  get(id: string) {
    const e = engine();
    const data = e.layerData(id);
    const info = e.status.layers.find((l) => l.id === id);
    if (!data || !info) return undefined;
    if (data.kind === 'surface') {
      const { nx, ny, xmin, ymin, dx, dy, values } = data.grid;
      return { kind: 'surface', id, label: info.label, color: info.color ?? '#9a9a9a', nx, ny, xmin, ymin, dx, dy, values };
    }
    if (data.kind === 'points') {
      const { points } = data;
      return { kind: 'points', id, label: info.label, attribution: info.attribution ?? '', origin: [...points.origin], positions: points.positions };
    }
    return undefined;
  },
  put(
    id: string,
    label: string | undefined,
    color: string | undefined,
    nx: number,
    ny: number,
    xmin: number,
    ymin: number,
    dx: number,
    dy: number,
    values: PyBuffer,
  ) {
    const e = engine();
    const buf = values.getBuffer('f32');
    let copy: Float32Array;
    try {
      if (!buf.c_contiguous) throw new Error('values must be C-contiguous');
      // Read straight from Python's memory; the copy is the layer's own, since that memory can move.
      copy = (buf.data as Float32Array).slice();
    } finally {
      buf.release();
      values.destroy();
    }
    if (typeof id !== 'string' || !ID.test(id)) throw new Error('surface: id must be [a-z0-9_]+');
    const existing = e.status.layers.find((l) => l.id === id);
    const surfaces = e.status.layers.filter((l) => l.kind === 'surface').length;
    const name = label ?? existing?.label ?? id;
    const unit = color ?? existing?.color ?? PALETTE[surfaces % PALETTE.length];
    if (name.length === 0 || name.length > 200) throw new Error(`surface ${id}: label must be 1 to 200 characters`);
    if (!COLOR.test(unit)) throw new Error(`surface ${id}: color must be #rrggbb`);
    const grid = checkedGrid(`surface ${id}`, { nx, ny, xmin, ymin, dx, dy }, copy);
    e.putLayer({ id, label: name, kind: 'surface', color: unit }, { kind: 'surface', grid });
  },
  remove: (id: string) => engine().removeLayer(id),
  tables: () => tablesNow().map(({ name, layer, label, rows, columns }) => ({ name, layer, label, rows, columns: columns.map((c) => c.name) })),
  table(name: string) {
    const t = tablesNow().find((x) => x.name === name);
    if (!t) return undefined;
    return {
      name,
      rows: t.rows,
      columns: t.table().columns.map((c) => (c.type === 'number' ? { name: c.name, type: c.type, values: c.values } : { name: c.name, type: c.type, codes: c.codes, categories: c.categories })),
    };
  },
};

let loading: Promise<PyodideAPI> | null = null;
let namespace: PyProxy | null = null;

/** Loads Python (once per page) and points scripts at `getEngine`. */
export async function loadPython(getEngine: () => SceneEngine | null): Promise<void> {
  currentEngine = getEngine;
  loading ??= (async () => {
    const { loadPyodide, version } = await import('pyodide');
    const py = await loadPyodide({ indexURL: `https://cdn.jsdelivr.net/pyodide/v${version}/full/` });
    await py.loadPackage('numpy');
    py.registerJsModule('_zmap_bridge', bridge);
    py.FS.writeFile(`${HOME}/viewer.py`, viewerSource);
    py.runPython(`import sys\nif ${JSON.stringify(HOME)} not in sys.path: sys.path.insert(0, ${JSON.stringify(HOME)})`);
    namespace = py.globals.get('dict')() as PyProxy;
    return py;
  })();
  try {
    await loading;
  } catch (err) {
    loading = null;
    throw err;
  }
}

/**
 * Runs `code` in the session's namespace (variables carry over between runs). Packages it imports
 * that Pyodide has, such as scipy, are loaded first. Returns whether it ran without raising.
 */
export async function runPython(code: string, write: (text: string) => void): Promise<boolean> {
  if (!loading) throw new Error('Python is not loaded');
  const py = await loading;
  py.setStdout({ batched: write });
  py.setStderr({ batched: write });
  try {
    await py.loadPackagesFromImports(code, { messageCallback: (m: string) => write(m) });
    const result: unknown = await py.runPythonAsync(code, { globals: namespace ?? undefined });
    if (result !== undefined) {
      write(String(result));
      (result as Partial<PyProxy>).destroy?.();
    }
    return true;
  } catch (err) {
    write(err instanceof Error ? err.message : String(err));
    return false;
  }
}
