/**
 * A table held as typed columns, one value per row: numbers (`NaN` where empty) or categories
 * (codes into a list of names, `-1` where empty). These are the layouts Apache Arrow uses, so a
 * table becomes an Arrow table without copying its values (see `toArrow`).
 */
export interface NumberColumn {
  name: string;
  type: 'number';
  values: Float64Array;
}

export interface CategoryColumn {
  name: string;
  type: 'category';
  /** Index into `categories`, or -1 where the row has no value. */
  codes: Int32Array;
  /** In order of first appearance. */
  categories: string[];
}

export type Column = NumberColumn | CategoryColumn;

export interface ColumnTable {
  rows: number;
  columns: Column[];
}

/** What a column holds, without its values. */
export interface ColumnSummary {
  name: string;
  type: Column['type'];
  /** For numbers: the smallest and largest finite values, or null if there are none. */
  range?: [number, number] | null;
  /** For categories: their names. */
  categories?: string[];
}

export function findColumn(table: ColumnTable, name: string): Column | undefined {
  return table.columns.find((c) => c.name === name);
}

export function summarizeColumn(column: Column): ColumnSummary {
  if (column.type === 'category') return { name: column.name, type: 'category', categories: [...column.categories] };
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of column.values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return { name: column.name, type: 'number', range: lo <= hi ? [lo, hi] : null };
}

/** The value of `column` at `row`: a number, a category's name, or null where empty. */
export function cellValue(column: Column, row: number): number | string | null {
  if (column.type === 'number') {
    const v = column.values[row];
    return Number.isFinite(v) ? v : null;
  }
  const code = column.codes[row];
  return code >= 0 ? column.categories[code] : null;
}

/** One row as an object, by column name. */
export function rowRecord(table: ColumnTable, row: number): Record<string, number | string | null> {
  const record: Record<string, number | string | null> = {};
  for (const c of table.columns) record[c.name] = cellValue(c, row);
  return record;
}

/** The rows of `column` at `rows`, in that order: a new column. */
export function takeRows<C extends Column>(column: C, rows: ArrayLike<number>): C {
  if (column.type === 'number') {
    const values = new Float64Array(rows.length);
    for (let k = 0; k < rows.length; k++) values[k] = column.values[rows[k]];
    return { ...column, values };
  }
  const codes = new Int32Array(rows.length);
  for (let k = 0; k < rows.length; k++) codes[k] = column.codes[rows[k]];
  return { ...column, codes };
}
