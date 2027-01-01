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
import type { Column, ColumnTable } from '@data-exp-lab/tables';
import type { ChartOutput } from '../charts/types';
import type { ModifierOutputKind } from '../model/document';
import viewerSource from './viewer.py?raw';
import { codeConsent } from './consent';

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
  return layerTables(e.tableSource());
}

/** A table as `viewer._table_in` reads it: typed arrays Python copies from once. */
function tableForPython(name: string, t: ColumnTable) {
  return {
    name,
    rows: t.rows,
    columns: t.columns.map((c) => (c.type === 'number' ? { name: c.name, type: c.type, values: c.values } : { name: c.name, type: c.type, codes: c.codes, categories: c.categories })),
  };
}

/** Python's columns as `viewer._table_out` gives them: (name, "number", float64) or (name, "category", int32 codes, names). */
function tableFromPython(columns: PyProxy): ColumnTable {
  const out: Column[] = [];
  let rows = 0;
  try {
    for (const item of columns as unknown as Iterable<PyProxy>) {
      const entry = item as PyProxy & { get(k: number): unknown };
      try {
        const name = String(entry.get(0));
        const type = String(entry.get(1));
        const array = entry.get(2) as PyBuffer;
        const buf = array.getBuffer(type === 'number' ? 'f64' : 'i32');
        let copy: Float64Array | Int32Array;
        try {
          copy = (buf.data as Float64Array | Int32Array).slice();
        } finally {
          buf.release();
          array.destroy();
        }
        rows = copy.length;
        if (type === 'number') out.push({ name, type: 'number', values: copy as Float64Array });
        else {
          const names = entry.get(3) as PyProxy;
          const categories = (names.toJs() as unknown[]).map(String);
          names.destroy();
          out.push({ name, type: 'category', codes: copy as Int32Array, categories });
        }
      } finally {
        entry.destroy();
      }
    }
  } finally {
    columns.destroy();
  }
  return { rows, columns: out };
}

/** The tables of a layer that has no array data of its own: a hole set's (by set or hole id), or lines'. */
function layerTablesOf(id: string) {
  const e = engine();
  const status = e.status.layers;
  const layer = status.find((l) => l.id === id);
  const setId = layer?.kind === 'hole' ? (layer.group?.id ?? layer.id) : status.some((l) => l.kind === 'hole' && l.group?.id === id) ? id : null;
  const all = tablesNow();
  if (setId !== null) {
    const members = new Set(status.filter((l) => l.kind === 'hole' && (l.group?.id ?? l.id) === setId).map((l) => l.id));
    const found = all.filter((t) => members.has(t.layer));
    if (found.length === 0) return undefined;
    const roleOf = (name: string): string => /_(header|lithology|samples)(_\d+)?$/.exec(name)?.[1] ?? 'header';
    const label = status.find((l) => members.has(l.id))?.group?.label ?? setId;
    return { id: setId, label, kind: 'hole', tables: found.map((t) => ({ name: t.name, role: roleOf(t.name) })) };
  }
  const own = all.find((t) => t.layer === id);
  return own ? { id, label: own.label, kind: layer?.kind ?? 'table', tables: [{ name: own.name, role: 'table' }] } : undefined;
}

/** What `viewer.py` imports as `_zmap_bridge`. Values cross once: into Python in get(), out in put(). */
const bridge = {
  layers: () => engine().status.layers.map(({ id, kind, label }) => ({ id, kind, label })),
  layer_tables: (id: string) => layerTablesOf(id),
  put_from_table(id: string, label: string, kind: ModifierOutputKind, schema: string | null | undefined, crs: string | null | undefined, columns: PyProxy) {
    const table = tableFromPython(columns);
    if (kind !== 'table' && kind !== 'points' && kind !== 'holes') throw new Error(`no kind ${String(kind)}`);
    const made = engine().putFromTable(id, label, { kind, schema: schema ?? null, crs: crs ?? null }, table);
    for (const w of made.warnings.slice(0, 5)) console.warn(`${id}: ${w}`);
    return kind === 'table' ? `A table of ${table.rows} rows.` : made.summary;
  },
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
      const channels = (points.channels ?? []).map((c) => (c.type === 'number' ? { name: c.name, type: c.type, values: c.values } : { name: c.name, type: c.type, codes: c.codes, categories: c.categories }));
      return { kind: 'points', id, label: info.label, attribution: info.attribution ?? '', origin: [...points.origin], positions: points.positions, channels };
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
  remove: (id: string) => engine().removePut(id),
  tables: () => tablesNow().map(({ name, layer, label, rows, columns }) => ({ name, layer, label, rows, columns: columns.map((c) => c.name) })),
  table(name: string) {
    const t = tablesNow().find((x) => x.name === name);
    return t ? tableForPython(name, t.table()) : undefined;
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
 * The code, with the imports the viewer module makes for it added: `to_pandas()` imports pandas
 * inside the module, where Pyodide's look at the script's imports cannot see it.
 */
export function withHiddenImports(code: string): string {
  return /\bto_pandas\s*\(/.test(code) ? `${code}\nimport pandas` : code;
}

/** One run at a time: runs share the interpreter and its output streams. */
let chain: Promise<unknown> = Promise.resolve();
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn);
  chain = run.catch(() => undefined);
  return run;
}

/** Puts tables into a namespace as `Table` variables of their names. */
function bind(py: PyodideAPI, globals: PyProxy, inputs: Readonly<Record<string, ColumnTable>>): void {
  const viewer = py.pyimport('viewer') as PyProxy & { _table_in(name: string, d: unknown): PyProxy };
  try {
    for (const [name, t] of Object.entries(inputs)) {
      const value = viewer._table_in(name, tableForPython(name, t));
      (globals as PyProxy & { set(k: string, v: unknown): void }).set(name, value);
      value.destroy();
    }
  } finally {
    viewer.destroy();
  }
}

/**
 * Runs `code` in the session's namespace (variables carry over between runs), with `inputs` set as
 * `Table` variables first. Packages it imports that Pyodide has, such as scipy, are loaded first.
 * Returns whether it ran without raising.
 */
export function runPython(code: string, write: (text: string) => void, inputs: Readonly<Record<string, ColumnTable>> = {}): Promise<boolean> {
  return exclusive(async () => {
    if (!loading) throw new Error('Python is not loaded');
    const py = await loading;
    py.setStdout({ batched: write });
    py.setStderr({ batched: write });
    try {
      if (namespace) bind(py, namespace, inputs);
      await py.loadPackagesFromImports(withHiddenImports(code), { messageCallback: (m: string) => write(m) });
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
  });
}

/**
 * Runs a chart script in a namespace of its own, with the viewer module's functions at hand; it
 * sets `chart` (Altair or matplotlib). Loads Python first if need be.
 */
export async function runChartPython(getEngine: () => SceneEngine | null, code: string): Promise<{ output: ChartOutput; printed: string[] }> {
  await codeConsent.clear(code);
  if (!loading) await loadPython(getEngine);
  const py = await loading!;
  return exclusive(async () => {
    const printed: string[] = [];
    const keep = (text: string): void => {
      printed.push(text);
    };
    py.setStdout({ batched: keep });
    py.setStderr({ batched: keep });
    const globals = py.globals.get('dict')() as PyProxy & { get(k: string): unknown };
    try {
      // Matplotlib draws off screen: the figure is sent on as SVG.
      await py.runPythonAsync('import os\nos.environ.setdefault("MPLBACKEND", "agg")\nfrom viewer import *', { globals });
      await py.loadPackagesFromImports(withHiddenImports(code), { messageCallback: () => undefined });
      await py.runPythonAsync(code, { globals });
      const viewer = py.pyimport('viewer') as PyProxy & { _chart_out(c: unknown): PyProxy };
      const chart = globals.get('chart');
      try {
        const out = viewer._chart_out(chart ?? null);
        const [kind, text] = out.toJs() as [string, string];
        out.destroy();
        return { output: kind === 'svg' ? { kind: 'svg', svg: text } : { kind: 'vega-lite', spec: JSON.parse(text) as Record<string, unknown> }, printed };
      } finally {
        (chart as Partial<PyProxy> | undefined)?.destroy?.();
        viewer.destroy();
      }
    } finally {
      globals.destroy();
    }
  });
}

/**
 * Runs a Python modifier: `code` in a namespace of its own, with each input a `Table` variable of
 * its name; it must set `result`. Loads Python first if need be. Gives the result and what it printed.
 */
export async function runModifierPython(
  getEngine: () => SceneEngine | null,
  code: string,
  inputs: Readonly<Record<string, ColumnTable>>,
): Promise<{ table: ColumnTable; printed: string[] }> {
  await codeConsent.clear(code);
  if (!loading) await loadPython(getEngine);
  const py = await loading!;
  return exclusive(async () => {
    const printed: string[] = [];
    const keep = (text: string): void => {
      printed.push(text);
    };
    py.setStdout({ batched: keep });
    py.setStderr({ batched: keep });
    const globals = py.globals.get('dict')() as PyProxy & { get(k: string): unknown; has(k: string): boolean };
    try {
      bind(py, globals, inputs);
      await py.loadPackagesFromImports(withHiddenImports(code), { messageCallback: () => undefined });
      await py.runPythonAsync(code, { globals });
      if (!globals.has('result')) throw new Error('The script must set result (a Table, a dict of arrays or a DataFrame).');
      const viewer = py.pyimport('viewer') as PyProxy & { _table_out(t: unknown): PyProxy };
      const result = globals.get('result');
      try {
        return { table: tableFromPython(viewer._table_out(result)), printed };
      } finally {
        (result as Partial<PyProxy>).destroy?.();
        viewer.destroy();
      }
    } finally {
      globals.destroy();
    }
  });
}
