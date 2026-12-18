/** Modifier templates: the catalog a new modifier starts from. Plugins contribute more. */
import { detectColumns, findHoleSchema, type HoleSchema } from '@data-exp-lab/formats';
import type { ColumnShape } from '../data/layerTables';
import type { Modifier } from '../model/document';
import { quoteIdent } from '../sql/database';

/** A table a template is offered: its name and columns. */
export interface TemplateTable {
  name: string;
  columns: readonly ColumnShape[];
}

export interface ModifierTemplate {
  id: string;
  /** What it runs on; SQL when not given. */
  op?: Modifier['op'];
  title: string;
  description: string;
  /** The tables it reads, by the name its query uses. */
  inputs: { name: string; label: string; optional?: boolean }[];
  /** The modifier for the tables chosen (by input name; optional ones may be missing). Throws when they will not do. */
  make(tables: Readonly<Record<string, TemplateTable>>, ctx: { holeSchemas: readonly HoleSchema[] }): Pick<Modifier, 'label' | 'query' | 'as'>;
}

const lower = (s: string): string => s.toLowerCase();

/**
 * One collar table, or a collar table and an interval table joined by hole id, made into holes. The
 * hole id columns are found as the hole reader finds them (a hole schema's names first); columns
 * the interval table has too are taken from it.
 */
export const CSV_TO_BOREHOLES: ModifierTemplate = {
  id: 'csv-to-boreholes',
  title: 'CSV → boreholes',
  description: 'Holes from a collar table (a row per hole: id, position, elevation) and, if there is one, an interval table (id, from, to, and what was found there).',
  inputs: [
    { name: 'collar', label: 'Collars' },
    { name: 'intervals', label: 'Intervals', optional: true },
  ],
  make(tables, { holeSchemas }) {
    const collar = tables.collar;
    if (!collar) throw new Error('Choose the collar table.');
    const intervals = tables.intervals;
    const headers = [collar, ...(intervals ? [intervals] : [])].map((t) => t.columns.map((c) => c.name));
    const schema = findHoleSchema(holeSchemas, headers);
    const as: Modifier['as'] = { kind: 'holes', schema: schema?.id ?? null, crs: null };
    const keyOf = (t: TemplateTable): ColumnShape => {
      const k = detectColumns(t.columns.map((c) => c.name), schema ?? undefined).hole;
      if (k === undefined) throw new Error(`${t.name} has no hole id column the viewer knows (such as hole, well, api or id).`);
      return t.columns[k];
    };
    const kc = keyOf(collar);
    if (!intervals) return { label: 'Boreholes', query: 'SELECT * FROM collar', as };
    const ki = keyOf(intervals);
    // Ids read as numbers in one table and text in the other still match.
    const side = (alias: string, c: ColumnShape, other: ColumnShape): string =>
      c.type === other.type ? `${alias}.${quoteIdent(c.name)}` : c.type === 'number' ? `CAST(CAST(${alias}.${quoteIdent(c.name)} AS BIGINT) AS VARCHAR)` : `${alias}.${quoteIdent(c.name)}`;
    const inIntervals = new Set(intervals.columns.map((c) => lower(c.name)));
    const shared = collar.columns.filter((c) => c !== kc && inIntervals.has(lower(c.name))).map((c) => quoteIdent(c.name));
    const all = [ki, ...intervals.columns.filter((c) => c !== ki && lower(c.name) === lower(kc.name))].map((c) => quoteIdent(c.name));
    const query = [
      `SELECT c.*${shared.length ? ` EXCLUDE (${shared.join(', ')})` : ''}, i.* EXCLUDE (${[...new Set(all)].join(', ')})`,
      'FROM intervals AS i',
      `JOIN collar AS c ON ${side('i', ki, kc)} = ${side('c', kc, ki)}`,
    ].join('\n');
    return { label: 'Boreholes', query, as };
  },
};

export const FILTER_ROWS: ModifierTemplate = {
  id: 'filter-rows',
  title: 'Filter rows',
  description: 'The rows of a table that meet a condition; edit the WHERE clause.',
  inputs: [{ name: 'input', label: 'Table' }],
  make: () => ({ label: 'Filtered', query: 'SELECT *\nFROM input\nWHERE true', as: { kind: 'table', schema: null, crs: null } }),
};

export const BLANK_QUERY: ModifierTemplate = {
  id: 'blank',
  title: 'Query',
  description: 'Any query over one input; add more inputs in the modifier.',
  inputs: [{ name: 'input', label: 'Table' }],
  make: () => ({ label: 'Query', query: 'SELECT *\nFROM input', as: { kind: 'table', schema: null, crs: null } }),
};

export const PYTHON_SCRIPT: ModifierTemplate = {
  id: 'python',
  op: 'python',
  title: 'Python script',
  description: 'A Python script over one input (a Table variable of its name); it sets result. NumPy is there, and packages Pyodide has load when imported.',
  inputs: [{ name: 'input', label: 'Table' }],
  make: () => ({
    label: 'Python',
    query: [
      '# Each input is a Table: input["column"] is a numpy array, input.columns a dict of them.',
      '# Set result to a Table, a dict of arrays or a DataFrame.',
      'import numpy as np',
      '',
      'result = dict(input.columns)',
      '',
    ].join('\n'),
    as: { kind: 'table', schema: null, crs: null },
  }),
};

/** Data made by the query alone, from no inputs (#100). */
export const GENERATE_SQL: ModifierTemplate = {
  id: 'generate-sql',
  title: 'Generate data (SQL)',
  description: 'A table made by the query itself, from no inputs: generate_series, random(), VALUES and so on. Make it points or holes in the modifier.',
  inputs: [],
  make: () => ({
    label: 'Generated',
    query: ['-- 100 points on a line; make it points with "Makes: Points".', 'SELECT i * 100.0 AS x, i * 50.0 AS y, 500 - i AS z', 'FROM generate_series(0, 99) AS t(i)'].join('\n'),
    as: { kind: 'table', schema: null, crs: null },
  }),
};

export const GENERATE_PYTHON: ModifierTemplate = {
  id: 'generate-python',
  op: 'python',
  title: 'Generate data (Python)',
  description: 'A table made by the script itself, from no inputs; it sets result. Make it points or holes in the modifier.',
  inputs: [],
  make: () => ({
    label: 'Generated',
    query: [
      '# Set result to a dict of arrays (or a Table or a DataFrame).',
      'import numpy as np',
      '',
      'rng = np.random.default_rng(0)',
      'n = 200',
      'result = {"x": rng.uniform(0, 10000, n), "y": rng.uniform(0, 10000, n), "z": rng.normal(500, 50, n)}',
      '',
    ].join('\n'),
    as: { kind: 'table', schema: null, crs: null },
  }),
};

/** The SQL plugin's; the Python plugin contributes {@link PYTHON_SCRIPT} and {@link GENERATE_PYTHON}. */
export const BUILTIN_TEMPLATES: readonly ModifierTemplate[] = [CSV_TO_BOREHOLES, FILTER_ROWS, BLANK_QUERY, GENERATE_SQL];
