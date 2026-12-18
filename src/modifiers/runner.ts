/**
 * Runs the document's modifiers: each enabled one runs its query over its inputs and its result is
 * made into its output. A modifier runs again when its query, inputs, output or input data change,
 * so one that reads another's output follows it. Free of Vue and vtk.js: the host does the rest.
 */
import { fromArrow, type ColumnTable } from '@data-exp-lab/tables';
import type { LayerTable } from '../data/layerTables';
import type { Modifier, ViewerDocument } from '../model/document';
import type { SqlDatabase } from '../sql/database';

export interface ModifierState {
  state: 'waiting' | 'running' | 'done' | 'error';
  message: string;
  warnings: string[];
}

export interface ModifierHost {
  doc(): ViewerDocument;
  tables(): readonly LayerTable[];
  database(): Promise<Pick<SqlDatabase, 'run'>>;
  /** Runs a Python modifier: its inputs as tables by name, giving its result and what it printed. */
  python(code: string, inputs: Readonly<Record<string, ColumnTable>>): Promise<{ table: ColumnTable & { skipped?: string[] }; printed: string[] }>;
  /** Makes the result into the output (null takes it away); returns what was made and the reader's warnings. */
  output(id: string, m: Modifier, result: ColumnTable | null, forget: boolean): { summary: string; warnings: string[] };
  status(id: string, state: ModifierState | null): void;
}

/** Most runs of one modifier before the others settle: more means modifiers that feed each other. */
const MAX_RUNS = 10;

/** The query a modifier runs: its script's, or its own. Null when its script is gone or of another language. */
export function modifierQuery(doc: ViewerDocument, m: Modifier): string | null {
  if (m.script === null) return m.query;
  const s = doc.scripts[m.script];
  return s?.language === m.op ? s.text : null;
}

/** Whether a table is (part of) modifier `id`'s own output. */
export const isOutputOf = (t: LayerTable, id: string): boolean => t.layer === id || t.layer.startsWith(`${id}:`);

export class ModifierRunner {
  private readonly host: ModifierHost;
  /** What each modifier's output was made from, as a key; 'off' and 'none' when there is none. */
  private readonly last = new Map<string, string>();
  private readonly ids = new WeakMap<object, number>();
  private nextId = 1;
  private runs = new Map<string, number>();
  private busy: Promise<void> | null = null;
  private again = false;
  private disposed = false;

  constructor(host: ModifierHost) {
    this.host = host;
  }

  /** Brings outputs up to date; call when the document or the tables change. Resolves when settled. */
  check(): Promise<void> {
    if (this.busy) {
      this.again = true;
      return this.busy;
    }
    this.busy = (async () => {
      try {
        do {
          this.again = false;
          const ran = await this.pass();
          if (!ran) this.runs.clear();
        } while (this.again && !this.disposed);
      } finally {
        this.busy = null;
      }
    })();
    return this.busy;
  }

  dispose(): void {
    this.disposed = true;
  }

  private token(o: object): number {
    let n = this.ids.get(o);
    if (n === undefined) this.ids.set(o, (n = this.nextId++));
    return n;
  }

  private settle(id: string, key: string, m: Modifier | null, state: ModifierState | null, forget: boolean): void {
    if (this.last.get(id) !== key) {
      if (this.last.has(id) && m) this.host.output(id, m, null, forget);
      this.last.set(id, key);
    }
    this.host.status(id, state);
  }

  /** One look at every modifier; true when one ran. */
  private async pass(): Promise<boolean> {
    let ran = false;
    const doc = this.host.doc();
    for (const id of [...this.last.keys()]) {
      if (id in doc.modifiers) continue;
      this.last.delete(id);
      this.host.output(id, { label: id, op: 'sql', inputs: {}, query: '', script: null, as: { kind: 'table', schema: null, crs: null }, enabled: false }, null, true);
      this.host.status(id, null);
    }
    for (const [id, m] of Object.entries(doc.modifiers)) {
      if (this.disposed) return ran;
      if (!m.enabled) {
        this.settle(id, 'off', m, { state: 'done', message: 'Off: it makes nothing.', warnings: [] }, false);
        continue;
      }
      const query = modifierQuery(doc, m);
      if (query === null) {
        this.settle(id, 'none', m, { state: 'error', message: `There is no ${m.op === 'sql' ? 'SQL' : 'Python'} script ${m.script}.`, warnings: [] }, false);
        continue;
      }
      if (!query.trim()) {
        this.settle(id, 'none', m, { state: 'waiting', message: 'Write a query.', warnings: [] }, false);
        continue;
      }
      const byName = new Map(this.host.tables().map((t) => [t.name, t]));
      const inputs = Object.entries(m.inputs);
      const missing = inputs.filter(([, table]) => !byName.has(table)).map(([name, table]) => `${name} (${table})`);
      if (missing.length) {
        this.settle(id, 'none', m, { state: 'waiting', message: `Waiting for ${missing.join(', ')}: not loaded, or not there.`, warnings: [] }, false);
        continue;
      }
      const own = inputs.find(([, table]) => isOutputOf(byName.get(table)!, id));
      if (own) {
        this.settle(id, 'none', m, { state: 'error', message: `${own[0]} is this modifier's own output.`, warnings: [] }, false);
        continue;
      }
      const used = inputs.map(([, table]) => byName.get(table)!);
      const key = JSON.stringify([m.op, query, m.inputs, m.as, m.label, used.map((t) => this.token(t.token))]);
      if (this.last.get(id) === key) continue;
      const count = (this.runs.get(id) ?? 0) + 1;
      this.runs.set(id, count);
      if (count > MAX_RUNS) {
        this.settle(id, 'none', m, { state: 'error', message: 'It keeps running: do modifiers read each other’s output?', warnings: [] }, false);
        continue;
      }
      ran = true;
      this.last.set(id, key);
      this.host.status(id, { state: 'running', message: m.op === 'python' ? 'Running (Python loads the first time)…' : 'Running…', warnings: [] });
      try {
        let result: ColumnTable & { skipped?: string[] };
        let printed: string[] = [];
        if (m.op === 'python') {
          const byInput = Object.fromEntries(inputs.map(([name, table]) => [name, byName.get(table)!.table()]));
          ({ table: result, printed } = await this.host.python(query, byInput));
        } else {
          const database = await this.host.database();
          const tables = new Map(used.map((t) => [t.name, t.table()]));
          result = await fromArrow(await database.run(tables, m.inputs, query));
        }
        if (this.disposed || this.last.get(id) !== key) continue;
        const made = this.host.output(id, m, result, false);
        const skipped = result.skipped?.length ? [`Columns of types that cannot be read were left out: ${result.skipped.join(', ')}.`] : [];
        const said = printed.length ? [`It printed: ${printed.slice(-5).join(' / ')}`] : [];
        this.host.status(id, { state: 'done', message: made.summary, warnings: [...skipped, ...made.warnings, ...said] });
      } catch (err) {
        if (this.disposed || this.last.get(id) !== key) continue;
        this.host.output(id, m, null, false);
        this.host.status(id, { state: 'error', message: err instanceof Error ? err.message : String(err), warnings: [] });
      }
    }
    // A run's output may be another's input: look again.
    if (ran) this.again = true;
    return ran;
  }
}
