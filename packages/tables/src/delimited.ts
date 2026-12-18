/**
 * Delimited text (CSV, TSV and the like) read into typed columns. The delimiter is found from the
 * header when not given. A column is numbers when every value in it is a number or empty,
 * otherwise categories.
 */
import { dsvFormat } from 'd3-dsv';
import type { Column, ColumnTable } from './columns.ts';

/** Most rows and columns read, so a stray file cannot exhaust memory. */
export const MAX_ROWS = 5_000_000;
export const MAX_COLUMNS = 1000;
/** Most distinct values a category column keeps; more, and the file is likely not what it seems. */
export const MAX_CATEGORIES = 100_000;

const DELIMITERS = [',', '\t', ';', '|'] as const;

/** Values read as empty in any column. */
const EMPTY = new Set(['', 'na', 'n/a', 'nan', 'null', 'none', '-']);

export interface DelimitedOptions {
  /** One character; found from the header when left out. */
  delimiter?: string;
}

/** The delimiter that splits the header into the most fields, comma on a tie. */
export function detectDelimiter(text: string): string {
  const header = text.slice(0, text.search(/\r?\n|$/));
  let best: string = DELIMITERS[0];
  let most = 0;
  for (const d of DELIMITERS) {
    const fields = dsvFormat(d).parseRows(header)[0]?.length ?? 0;
    if (fields > most) {
      best = d;
      most = fields;
    }
  }
  return best;
}

const isEmpty = (s: string): boolean => EMPTY.has(s.trim().toLowerCase());

/** A number, or NaN for anything else. Thousands separators are not numbers here. */
function toNumber(s: string): number {
  const t = s.trim();
  return /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t) ? Number(t) : NaN;
}

/** Reads `text`, whose first row names the columns. Blank names become `column_<n>`; repeated names get a suffix. */
export function readDelimited(text: string, options: DelimitedOptions = {}): ColumnTable {
  const delimiter = options.delimiter ?? detectDelimiter(text);
  if (delimiter.length !== 1) throw new Error('the delimiter must be one character');
  const parsed = dsvFormat(delimiter).parseRows(text);
  const header = parsed.shift();
  if (!header || header.length === 0) throw new Error('no header row');
  if (header.length > MAX_COLUMNS) throw new Error(`more than ${MAX_COLUMNS} columns`);
  const body = parsed.filter((r) => r.some((v) => v.trim() !== ''));
  if (body.length > MAX_ROWS) throw new Error(`more than ${MAX_ROWS} rows`);

  const seen = new Map<string, number>();
  const names = header.map((raw, i) => {
    const base = raw.trim() || `column_${i + 1}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n === 0 ? base : `${base}_${n + 1}`;
  });

  const columns: Column[] = names.map((name, i) => {
    let numeric = true;
    for (const row of body) {
      const s = row[i] ?? '';
      if (!isEmpty(s) && Number.isNaN(toNumber(s))) {
        numeric = false;
        break;
      }
    }
    if (numeric) {
      const values = new Float64Array(body.length);
      body.forEach((row, r) => (values[r] = isEmpty(row[i] ?? '') ? NaN : toNumber(row[i])));
      return { name, type: 'number', values };
    }
    const codes = new Int32Array(body.length);
    const index = new Map<string, number>();
    const categories: string[] = [];
    body.forEach((row, r) => {
      const s = (row[i] ?? '').trim();
      if (isEmpty(s)) {
        codes[r] = -1;
        return;
      }
      let code = index.get(s);
      if (code === undefined) {
        if (categories.length >= MAX_CATEGORIES) throw new Error(`column ${name}: more than ${MAX_CATEGORIES} distinct values`);
        code = categories.length;
        index.set(s, code);
        categories.push(s);
      }
      codes[r] = code;
    });
    return { name, type: 'category', codes, categories };
  });
  return { rows: body.length, columns };
}
