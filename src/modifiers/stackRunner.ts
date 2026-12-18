/**
 * Runs items' modifier stacks: each enabled step in order over the item's data, the last result
 * shown in its place. A step that fails is passed over (its input goes on) and marked, as Blender
 * does. A stack runs again when it, its item's data or the step types offered change. Free of Vue
 * and vtk.js: the host reads the data and shows the result.
 */
import type { ColumnTable } from '@data-exp-lab/tables';
import type { StackStep, ViewerDocument } from '../model/document';
import { paramsOf } from '../model/params';
import type { StackItemKind, StepEnv, StepType } from './steps';

export interface StackStepStatus {
  /** Rows and columns of what it made; for a step passed over, of what went past it. */
  rows: number;
  columns: string[];
  state: 'done' | 'off' | 'error';
  message: string;
}

export interface StackStatus {
  state: 'running' | 'done' | 'error' | 'waiting';
  message: string;
  /** The item's own data, before the stack. */
  input: { rows: number; columns: string[] } | null;
  /** By step id; a step not run yet has none. */
  steps: Record<string, StackStepStatus>;
}

export interface StackHost {
  doc(): ViewerDocument;
  stepTypes(): readonly StepType[];
  /** An item's data before its stack, and an object that changes when the data does; null when it has none yet. */
  input(id: string): { kind: StackItemKind; table: ColumnTable; token: object } | null;
  env: StepEnv;
  /** Shows a stack's result in place of the item's data (null: its own data again). Throws if it cannot. */
  output(id: string, result: ColumnTable | null): void;
  status(id: string, status: StackStatus | null): void;
}

const columnsOf = (t: ColumnTable): string[] => t.columns.map((c) => c.name);

export class StackRunner {
  private readonly host: StackHost;
  /** What each item's shown result was made from, as a key. */
  private readonly last = new Map<string, string>();
  private readonly ids = new WeakMap<object, number>();
  private nextId = 1;
  private busy: Promise<void> | null = null;
  private again = false;
  private disposed = false;

  constructor(host: StackHost) {
    this.host = host;
  }

  /** Brings every stack's result up to date; call when the document or the data change. */
  check(): Promise<void> {
    if (this.busy) {
      this.again = true;
      return this.busy;
    }
    this.busy = (async () => {
      try {
        do {
          this.again = false;
          await this.pass();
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

  /** The key a stack's result is made from now: its steps, the data, and which step types there are. */
  private keyFor(id: string): string | null {
    const steps = this.host.doc().stacks[id];
    const input = this.host.input(id);
    if (!steps || !input) return null;
    const types = new Set(this.host.stepTypes().map((t) => t.id));
    return JSON.stringify([steps, input.kind, this.token(input.token), steps.map((s) => types.has(s.type))]);
  }

  private async pass(): Promise<void> {
    const doc = this.host.doc();
    for (const id of [...this.last.keys()]) {
      if (id in doc.stacks) continue;
      this.last.delete(id);
      this.host.output(id, null);
      this.host.status(id, null);
    }
    for (const [id, steps] of Object.entries(doc.stacks)) {
      if (this.disposed) return;
      const input = this.host.input(id);
      if (!input) {
        if (this.last.get(id) !== 'none') {
          this.last.set(id, 'none');
          this.host.status(id, { state: 'waiting', message: 'Waiting for the item’s data.', input: null, steps: {} });
        }
        continue;
      }
      const key = this.keyFor(id)!;
      if (this.last.get(id) === key) continue;
      this.last.set(id, key);
      await this.run(id, steps, input, key);
    }
  }

  private async run(id: string, steps: readonly StackStep[], input: { kind: StackItemKind; table: ColumnTable }, key: string): Promise<void> {
    const types = new Map(this.host.stepTypes().map((t) => [t.id, t]));
    const status: StackStatus = {
      state: 'running',
      message: 'Running…',
      input: { rows: input.table.rows, columns: columnsOf(input.table) },
      steps: {},
    };
    const stale = (): boolean => this.disposed || this.last.get(id) !== key;
    this.host.status(id, { ...status });
    let table = input.table;
    let applied = 0;
    let failed = 0;
    for (const step of steps) {
      const type = types.get(step.type);
      const passOver = (state: StackStepStatus['state'], message: string): void => {
        status.steps = { ...status.steps, [step.id]: { rows: table.rows, columns: columnsOf(table), state, message } };
      };
      if (!step.enabled) {
        passOver('off', 'Off.');
        continue;
      }
      if (!type) {
        failed++;
        passOver('error', `There is no step type ${step.type}: is its plugin turned on?`);
        continue;
      }
      if (!type.kinds.includes(input.kind)) {
        failed++;
        passOver('error', `${type.title} does not apply to ${input.kind}.`);
        continue;
      }
      try {
        const made = await type.run(table, paramsOf(type, step), this.host.env);
        if (stale()) return;
        table = made;
        applied++;
        status.steps = { ...status.steps, [step.id]: { rows: table.rows, columns: columnsOf(table), state: 'done', message: '' } };
      } catch (err) {
        if (stale()) return;
        failed++;
        passOver('error', err instanceof Error ? err.message : String(err));
      }
      this.host.status(id, { ...status });
    }
    if (stale()) return;
    let shown = applied > 0;
    try {
      this.host.output(id, shown ? table : null);
    } catch (err) {
      shown = false;
      failed++;
      this.host.output(id, null);
      status.state = 'error';
      status.message = `The result cannot be shown: ${err instanceof Error ? err.message : String(err)}`;
    }
    const n = (k: number, one: string): string => `${k.toLocaleString()} ${one}${k === 1 ? '' : 's'}`;
    if (status.message === 'Running…') status.message = shown ? `${n(input.table.rows, 'row')} in, ${n(table.rows, 'row')} out.` : 'No steps on: the item’s own data is shown.';
    status.state = failed > 0 ? 'error' : 'done';
    this.host.status(id, status);
  }
}
