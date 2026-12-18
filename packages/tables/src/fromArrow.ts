/**
 * An Apache Arrow table (a DuckDB result, a file from Python) back into columns. Numbers of any
 * width, decimals, dates and times become numbers (64-bit integers beyond 2^53 lose precision;
 * dates and timestamps are milliseconds since 1970); strings, dictionaries and booleans become
 * categories. Other types (lists, structs, binary) are left out and named in `skipped`.
 */
import type { Table } from 'apache-arrow';
import type { Column, ColumnTable } from './columns.ts';
import { MAX_CATEGORIES, MAX_ROWS } from './delimited.ts';

export async function fromArrow(table: Table): Promise<ColumnTable & { skipped: string[] }> {
  const { DataType } = await import('apache-arrow');
  const rows = table.numRows;
  if (rows > MAX_ROWS) throw new Error(`more than ${MAX_ROWS} rows`);
  const columns: Column[] = [];
  const skipped: string[] = [];
  for (const [k, field] of table.schema.fields.entries()) {
    const vector = table.getChildAt(k);
    if (!vector) continue;
    const type = field.type;
    const numeric = DataType.isFloat(type) || DataType.isInt(type) || DataType.isDecimal(type) || DataType.isDate(type) || DataType.isTimestamp(type) || DataType.isTime(type);
    if (numeric) {
      const values = new Float64Array(rows);
      // A decimal's value comes as its unscaled integer: 12.5 in DECIMAL(4,1) is 125.
      const scale = DataType.isDecimal(type) ? 10 ** (type as { scale: number }).scale : 1;
      for (let r = 0; r < rows; r++) {
        const v: unknown = vector.get(r);
        values[r] = v === null || v === undefined ? NaN : v instanceof Date ? v.getTime() : Number(v) / scale;
      }
      columns.push({ name: field.name, type: 'number', values });
    } else if (DataType.isUtf8(type) || DataType.isLargeUtf8(type) || DataType.isDictionary(type) || DataType.isBool(type)) {
      const codes = new Int32Array(rows);
      const index = new Map<string, number>();
      const categories: string[] = [];
      for (let r = 0; r < rows; r++) {
        const v: unknown = vector.get(r);
        if (v === null || v === undefined) {
          codes[r] = -1;
          continue;
        }
        const s = String(v);
        let code = index.get(s);
        if (code === undefined) {
          if (categories.length >= MAX_CATEGORIES) throw new Error(`column ${field.name}: more than ${MAX_CATEGORIES} distinct values`);
          code = categories.length;
          index.set(s, code);
          categories.push(s);
        }
        codes[r] = code;
      }
      columns.push({ name: field.name, type: 'category', codes, categories });
    } else {
      skipped.push(field.name);
    }
  }
  return { rows, columns, skipped };
}
