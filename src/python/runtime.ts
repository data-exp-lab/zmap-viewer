/**
 * Python in the page, for the viewer's Python panel: Pyodide on the main thread, so scripts read
 * the scene's arrays and the scene reads their results without a worker's extra copies.
 *
 * Loaded on first use. The loader is the npm package; the interpreter and packages come from the
 * Pyodide CDN at the same version.
 */
import type { PyodideAPI } from 'pyodide';
import type { PyBuffer, PyProxy } from 'pyodide/ffi';
import { surfaceFromGrid } from '../data/gridSurface';
import type { SceneEngine } from '../scene/engine';
import viewerSource from './viewer.py?raw';

const PALETTE = ['#4e79a7', '#76b7b2', '#59a14f', '#edc948', '#f28e2b', '#e15759', '#b07aa1', '#9c755f'];
const HOME = '/home/pyodide';

/** The engine scripts act on; the scene sets it, and it changes when a dataset reloads. */
let currentEngine: () => SceneEngine | null = () => null;

function engine(): SceneEngine {
  const e = currentEngine();
  if (!e || e.status.phase !== 'ready') throw new Error('the scene has not loaded');
  return e;
}

/** What `viewer.py` imports as `_zmap_bridge`. Values cross once: into Python in get(), out in put(). */
const bridge = {
  surfaces: () => engine().status.surfaces.map(({ id, label }) => ({ id, label })),
  remote_layers: () => Object.keys(engine().status.remote).filter((id) => engine().layerData(id)),
  get(id: string) {
    const found = engine().layerData(id);
    if (!found) return undefined;
    if ('surface' in found) {
      const { id: sid, label, color, grid } = found.surface;
      const { nx, ny, xmin, ymin, dx, dy, values } = grid;
      return { kind: 'surface', id: sid, label, color, nx, ny, xmin, ymin, dx, dy, values };
    }
    const { label, attribution, points } = found;
    return { kind: 'points', id, label, attribution, origin: [...points.origin], positions: points.positions };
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
    const existing = e.status.surfaces.find((s) => s.id === id);
    const buf = values.getBuffer('f32');
    let copy: Float32Array;
    try {
      if (!buf.c_contiguous) throw new Error('values must be C-contiguous');
      // Read straight from Python's memory; the copy is the surface's own, since that memory can move.
      copy = (buf.data as Float32Array).slice();
    } finally {
      buf.release();
      values.destroy();
    }
    const surface = surfaceFromGrid(
      {
        id,
        label: label ?? existing?.label ?? id,
        color: color ?? existing?.color ?? PALETTE[e.status.surfaces.length % PALETTE.length],
      },
      { nx, ny, xmin, ymin, dx, dy },
      copy,
    );
    e.putSurface(surface);
  },
  remove: (id: string) => engine().removeSurface(id),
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
