/**
 * Modifier stack steps: what each type of step is, its parameters, and how it makes its result from
 * its input. Plugins contribute step types (`stackSteps`); the core's run in plain JS, so a stack
 * needs neither DuckDB nor Python unless a step of theirs is in it.
 */
import { cellValue, findColumn, takeRows, type Column, type ColumnTable } from '@data-exp-lab/tables';
import type { StackStep, StepParam } from '../model/document';

/** What a step can be applied to. */
export type StackItemKind = 'table' | 'points';

export type ParamSpec = { name: string; label: string; help?: string } & (
  | { kind: 'column'; numeric?: boolean; default?: string }
  | { kind: 'columns'; default?: string[] }
  | { kind: 'number'; default: number; min?: number; max?: number; step?: number }
  | { kind: 'text'; default: string; placeholder?: string }
  | { kind: 'choice'; default: string; options: readonly { value: string; label: string }[] }
  | { kind: 'boolean'; default: boolean }
  | { kind: 'code'; language: 'sql' | 'python'; default: string }
);

/** What a step can call on: DuckDB and Python, each only from its plugin. */
export interface StepEnv {
  /** Runs `query`, in which `input` is the step's input table. */
  sql(input: ColumnTable, query: string): Promise<ColumnTable>;
  /** Runs a script with the step's input as `table`; it sets `result`. */
  python(code: string, input: ColumnTable): Promise<{ table: ColumnTable; printed: string[] }>;
}

export interface StepType {
  /** Lower case letters, digits and -. */
  id: string;
  title: string;
  description: string;
  kinds: readonly StackItemKind[];
  params: readonly ParamSpec[];
  /** A few words on what this step does with these parameters, for its card's header. */
  summary?(params: Readonly<Record<string, StepParam>>): string;
  run(input: ColumnTable, params: Readonly<Record<string, StepParam>>, env: StepEnv): Promise<ColumnTable> | ColumnTable;
}

/** A step's parameters with every one its type has: the step's own value, or else the default. */
export function paramsOf(type: { params: readonly ParamSpec[] }, step: Pick<StackStep, 'params'>): Record<string, StepParam> {
  const out: Record<string, StepParam> = {};
  for (const p of type.params) {
    const v = step.params[p.name];
    const fits =
      v !== undefined &&
      (p.kind === 'number' ? typeof v === 'number' : p.kind === 'boolean' ? typeof v === 'boolean' : p.kind === 'columns' ? Array.isArray(v) : typeof v === 'string');
    out[p.name] = fits ? v : (p.default ?? (p.kind === 'columns' ? [] : ''));
  }
  return out;
}

const text = (v: StepParam | undefined): string => (typeof v === 'string' ? v : '');
const num = (v: StepParam | undefined, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

function column(table: ColumnTable, name: string): Column {
  if (!name) throw new Error('Pick a column.');
  const c = findColumn(table, name);
  if (!c) throw new Error(`There is no column ${name}.`);
  return c;
}

function keepRows(table: ColumnTable, rows: ArrayLike<number>): ColumnTable {
  return { rows: rows.length, columns: table.columns.map((c) => takeRows(c, rows)) };
}

const OPS = [
  { value: '=', label: 'is' },
  { value: '!=', label: 'is not' },
  { value: '<', label: '<' },
  { value: '<=', label: '≤' },
  { value: '>', label: '>' },
  { value: '>=', label: '≥' },
  { value: 'contains', label: 'contains' },
  { value: 'empty', label: 'is empty' },
  { value: 'not-empty', label: 'is not empty' },
] as const;

/** Whether row `r` of `c` passes `op value`; numbers compare as numbers when the value is one. */
function passes(c: Column, r: number, op: string, value: string): boolean {
  const v = cellValue(c, r);
  if (op === 'empty') return v === null || v === '';
  if (op === 'not-empty') return v !== null && v !== '';
  if (v === null) return false;
  if (op === 'contains') return String(v).toLowerCase().includes(value.toLowerCase());
  const n = Number(value);
  const numeric = typeof v === 'number' && value.trim() !== '' && Number.isFinite(n);
  const cmp = numeric ? (v as number) - n : String(v).localeCompare(value, undefined, { numeric: true });
  switch (op) {
    case '=':
      return cmp === 0;
    case '!=':
      return cmp !== 0;
    case '<':
      return cmp < 0;
    case '<=':
      return cmp <= 0;
    case '>':
      return cmp > 0;
    case '>=':
      return cmp >= 0;
    default:
      throw new Error(`No comparison ${op}.`);
  }
}

export const FILTER: StepType = {
  id: 'filter',
  title: 'Filter',
  description: 'Keeps the rows whose column passes a test.',
  kinds: ['table', 'points'],
  params: [
    { name: 'column', label: 'Column', kind: 'column' },
    { name: 'op', label: 'Test', kind: 'choice', default: '>', options: OPS },
    { name: 'value', label: 'Value', kind: 'text', default: '', placeholder: 'a number or text' },
  ],
  summary: (p) => {
    const op = OPS.find((o) => o.value === p.op)?.label ?? String(p.op);
    return p.column ? `${p.column} ${op}${p.op === 'empty' || p.op === 'not-empty' ? '' : ` ${p.value}`}` : '';
  },
  run(input, p) {
    const c = column(input, text(p.column));
    const op = text(p.op);
    const value = text(p.value);
    // A test with nothing to test against keeps every row, until a value is given.
    if (value.trim() === '' && op !== 'empty' && op !== 'not-empty') return input;
    const rows: number[] = [];
    for (let r = 0; r < input.rows; r++) if (passes(c, r, op, value)) rows.push(r);
    return keepRows(input, rows);
  },
};

export const THIN: StepType = {
  id: 'thin',
  title: 'Thin',
  description: 'Keeps every nth row, for a lighter view of a dense set.',
  kinds: ['table', 'points'],
  params: [{ name: 'every', label: 'Keep every', kind: 'number', default: 10, min: 1, max: 100000, step: 1 }],
  summary: (p) => `every ${num(p.every, 10)}`,
  run(input, p) {
    const every = Math.max(1, Math.round(num(p.every, 10)));
    return keepRows(input, Int32Array.from({ length: Math.ceil(input.rows / every) }, (_, k) => k * every));
  },
};

/** A small, seeded generator (mulberry32), so a sample is the same each run. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const SAMPLE: StepType = {
  id: 'sample',
  title: 'Random sample',
  description: 'Keeps a random share of the rows; the same seed keeps the same rows.',
  kinds: ['table', 'points'],
  params: [
    { name: 'percent', label: 'Percent', kind: 'number', default: 10, min: 0, max: 100, step: 1 },
    { name: 'seed', label: 'Seed', kind: 'number', default: 1, min: 0, max: 2 ** 31, step: 1 },
  ],
  summary: (p) => `${num(p.percent, 10)}%`,
  run(input, p) {
    const share = Math.min(100, Math.max(0, num(p.percent, 10))) / 100;
    const next = random(num(p.seed, 1));
    const rows: number[] = [];
    for (let r = 0; r < input.rows; r++) if (next() < share) rows.push(r);
    return keepRows(input, rows);
  },
};

export const SORT: StepType = {
  id: 'sort',
  title: 'Sort and limit',
  description: 'Orders the rows by a column, and keeps the first ones.',
  kinds: ['table', 'points'],
  params: [
    { name: 'column', label: 'By', kind: 'column' },
    { name: 'descending', label: 'Largest first', kind: 'boolean', default: false },
    { name: 'limit', label: 'Keep (0 for all)', kind: 'number', default: 0, min: 0, step: 1 },
  ],
  summary: (p) => [p.column ? `by ${p.column}${p.descending ? ' ↓' : ''}` : '', num(p.limit, 0) > 0 ? `first ${num(p.limit, 0)}` : ''].filter(Boolean).join(', '),
  run(input, p) {
    let rows = Array.from({ length: input.rows }, (_, r) => r);
    if (text(p.column)) {
      const c = column(input, text(p.column));
      const sign = p.descending ? -1 : 1;
      rows.sort((a, b) => {
        const x = cellValue(c, a);
        const y = cellValue(c, b);
        // Empty cells go last either way.
        if (x === null || y === null) return x === null ? (y === null ? a - b : 1) : -1;
        const d = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
        return d !== 0 ? sign * d : a - b;
      });
    }
    const limit = Math.round(num(p.limit, 0));
    if (limit > 0) rows = rows.slice(0, limit);
    return keepRows(input, rows);
  },
};

export const SELECT_COLUMNS: StepType = {
  id: 'select-columns',
  title: 'Choose columns',
  description: 'Keeps the columns ticked, in their order. A points layer needs its x, y and z.',
  kinds: ['table', 'points'],
  params: [{ name: 'columns', label: 'Columns', kind: 'columns' }],
  summary: (p) => (Array.isArray(p.columns) ? `${p.columns.length} kept` : ''),
  run(input, p) {
    const keep = new Set(Array.isArray(p.columns) ? p.columns : []);
    return { rows: input.rows, columns: input.columns.filter((c) => keep.has(c.name)) };
  },
};

export const RENAME: StepType = {
  id: 'rename',
  title: 'Rename column',
  description: 'Gives a column a new name.',
  kinds: ['table', 'points'],
  params: [
    { name: 'column', label: 'Column', kind: 'column' },
    { name: 'to', label: 'New name', kind: 'text', default: '' },
  ],
  summary: (p) => (p.column && p.to ? `${p.column} → ${p.to}` : ''),
  run(input, p) {
    const from = column(input, text(p.column));
    const to = text(p.to).trim();
    if (!to) throw new Error('Give the new name.');
    if (to !== from.name && findColumn(input, to)) throw new Error(`There is a column ${to} already.`);
    return { rows: input.rows, columns: input.columns.map((c) => (c === from ? { ...c, name: to } : c)) };
  },
};

export const SCALE: StepType = {
  id: 'scale',
  title: 'Scale and offset',
  description: 'Multiplies a column of numbers, then adds to it: z × 1 + 50 lifts points 50 ft, say.',
  kinds: ['table', 'points'],
  params: [
    { name: 'column', label: 'Column', kind: 'column', numeric: true, default: 'z' },
    { name: 'scale', label: 'Times', kind: 'number', default: 1, step: 0.1 },
    { name: 'offset', label: 'Plus', kind: 'number', default: 0, step: 1 },
  ],
  summary: (p) => (p.column ? `${p.column} × ${num(p.scale, 1)} + ${num(p.offset, 0)}` : ''),
  run(input, p) {
    const c = column(input, text(p.column));
    if (c.type !== 'number') throw new Error(`${c.name} is not numbers.`);
    const scale = num(p.scale, 1);
    const offset = num(p.offset, 0);
    const values = c.values.map((v) => v * scale + offset);
    return { rows: input.rows, columns: input.columns.map((x) => (x === c ? { ...c, values } : x)) };
  },
};

export const CORE_STEPS: readonly StepType[] = [FILTER, THIN, SAMPLE, SORT, SELECT_COLUMNS, RENAME, SCALE];

export const DERIVE: StepType = {
  id: 'derive',
  title: 'Add a column',
  description: 'Computes a column with a DuckDB expression over the others, or replaces one of that name.',
  kinds: ['table', 'points'],
  params: [
    { name: 'name', label: 'Name', kind: 'text', default: 'value' },
    { name: 'expression', label: 'Expression', kind: 'text', default: '', placeholder: 'z - 500, or upper(unit)' },
  ],
  summary: (p) => (p.name && p.expression ? `${p.name} = ${p.expression}` : ''),
  async run(input, p, env) {
    const name = text(p.name).trim();
    const expr = text(p.expression).trim();
    if (!name) throw new Error('Name the column.');
    if (!expr) throw new Error('Write the expression.');
    const quoted = `"${name.replace(/"/g, '""')}"`;
    const exists = input.columns.some((c) => c.name === name);
    return env.sql(input, exists ? `SELECT * REPLACE ((${expr}) AS ${quoted}) FROM input` : `SELECT *, (${expr}) AS ${quoted} FROM input`);
  },
};

export const CUSTOM_SQL: StepType = {
  id: 'sql',
  title: 'SQL',
  description: 'A DuckDB query, in which the step’s input is the table input.',
  kinds: ['table', 'points'],
  params: [{ name: 'query', label: 'Query', kind: 'code', language: 'sql', default: 'SELECT *\nFROM input', help: 'The step’s input is the table input.' }],
  summary: (p) => text(p.query).replace(/\s+/g, ' ').trim().slice(0, 60),
  run(input, p, env) {
    if (!text(p.query).trim()) throw new Error('Write a query.');
    return env.sql(input, text(p.query));
  },
};

export const SQL_STEPS: readonly StepType[] = [DERIVE, CUSTOM_SQL];

export const CUSTOM_PYTHON: StepType = {
  id: 'python',
  title: 'Python',
  description: 'A Python script: the step’s input is the Table table, and the script sets result.',
  kinds: ['table', 'points'],
  params: [{ name: 'script', label: 'Script', kind: 'code', language: 'python', default: 'result = table', help: 'The input is table; set result.' }],
  summary: (p) => text(p.script).split('\n').find((l) => l.trim() && !l.trim().startsWith('#'))?.trim().slice(0, 60) ?? '',
  async run(input, p, env) {
    if (!text(p.script).trim()) throw new Error('Write a script.');
    return (await env.python(text(p.script), input)).table;
  },
};
