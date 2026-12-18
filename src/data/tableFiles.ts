/** Delimited text files read as tables of their own (not layers): raw input for modifiers. */
import { readDelimited, type ColumnTable } from '@data-exp-lab/tables';

/** Largest file read whole into a table. */
export const MAX_TABLE_FILE_BYTES = 200 * 1024 * 1024;
export const TABLE_FILE = /\.(csv|tsv|txt)$/i;

/** A table id from a file name, not one of `taken`: `Holes (2).csv` → `holes_2`. */
export function tableFileId(name: string, taken: ReadonlySet<string>): string {
  const base =
    name
      .replace(/\.[^.]*$/, '')
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 56) || 'table';
  const start = /^[a-z_]/.test(base) ? base : `t_${base}`;
  let id = start;
  for (let n = 2; taken.has(id); n++) id = `${start}_${n}`;
  return id;
}

export async function readTableFile(file: File, taken: ReadonlySet<string>): Promise<{ id: string; label: string; table: ColumnTable }> {
  if (!TABLE_FILE.test(file.name)) throw new Error(`${file.name}: not a .csv, .tsv or .txt file`);
  if (file.size > MAX_TABLE_FILE_BYTES) throw new Error(`${file.name}: larger than ${MAX_TABLE_FILE_BYTES / 1024 / 1024} MB`);
  const table = readDelimited(await file.text());
  return { id: tableFileId(file.name, taken), label: file.name, table };
}
