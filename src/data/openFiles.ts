/**
 * Files opened one by one (or dropped), not as a dataset folder (#101): CSV tables that a hole
 * schema recognises become a hole set (one per schema), other delimited text becomes tables, and
 * ZMAP grids become surfaces. Everything else is reported and left alone.
 */
import { csvHeader, parseZmap, schemaMatches, type HoleSchema, type RegularGrid } from '@data-exp-lab/formats';
import { readDelimited, type ColumnTable } from '@data-exp-lab/tables';
import { PALETTE } from './palette';
import { MAX_TABLE_FILE_BYTES, TABLE_FILE, tableFileId } from './tableFiles';

export interface FileTarget {
  holeSchemas: readonly HoleSchema[];
  /** Ids in use: layers, hole sets, tables and modifiers. */
  taken: ReadonlySet<string>;
  putTable(id: string, label: string, table: ColumnTable): void;
  putHoles(id: string, label: string, files: { name: string; text: string }[], schema: string): { summary: string; warnings: string[] };
  putSurface(id: string, label: string, color: string, grid: RegularGrid): void;
}

/** What happened to each file (or group of files), a line each. */
export async function openFiles(files: readonly File[], target: FileTarget): Promise<string[]> {
  const said: string[] = [];
  const taken = new Set(target.taken);
  const idFor = (name: string): string => {
    const id = tableFileId(name, taken);
    taken.add(id);
    return id;
  };
  const tables: { name: string; text: string }[] = [];
  let surfaces = 0;
  for (const file of files) {
    if (file.size > MAX_TABLE_FILE_BYTES) {
      said.push(`${file.name}: larger than ${MAX_TABLE_FILE_BYTES / 1024 / 1024} MB, not opened.`);
      continue;
    }
    if (/\.(prj|json)$/i.test(file.name) || file.name.startsWith('.')) {
      said.push(`${file.name}: not opened (a .prj or a view goes with a dataset folder, or Open view).`);
      continue;
    }
    const text = await file.text();
    if (TABLE_FILE.test(file.name) && !looksLikeZmap(text)) {
      tables.push({ name: file.name, text });
      continue;
    }
    try {
      const grid = parseZmap(text);
      const id = idFor(file.name);
      target.putSurface(id, file.name.replace(/\.[^.]*$/, ''), PALETTE[surfaces++ % PALETTE.length], grid);
      said.push(`${file.name}: a surface, ${id}.`);
    } catch (err) {
      said.push(`${file.name}: not a table or a ZMAP grid (${err instanceof Error ? err.message : String(err)}).`);
    }
  }

  // Tables a hole schema recognises, by schema: a collar and its interval tables make one set.
  const bySchema = new Map<HoleSchema, { name: string; text: string }[]>();
  const plain: { name: string; text: string }[] = [];
  for (const t of tables) {
    const header = csvHeader(t.text);
    const schema = target.holeSchemas.find((s) => schemaMatches(s, [header]));
    if (schema) bySchema.set(schema, [...(bySchema.get(schema) ?? []), t]);
    else plain.push(t);
  }
  for (const [schema, set] of bySchema) {
    const id = idFor(schema.id);
    try {
      const made = target.putHoles(id, schema.title, set, schema.id);
      said.push(`${set.map((t) => t.name).join(', ')}: ${schema.title}, ${made.summary}${made.warnings.length ? ` ${made.warnings.slice(0, 3).join(' ')}` : ''}`);
    } catch (err) {
      said.push(`${set.map((t) => t.name).join(', ')}: ${err instanceof Error ? err.message : String(err)}`);
      plain.push(...set);
    }
  }
  for (const t of plain) {
    try {
      const id = idFor(t.name);
      const table = readDelimited(t.text);
      target.putTable(id, t.name, table);
      said.push(`${t.name}: a table, ${id} (${table.rows.toLocaleString()} rows); make it points or holes with a modifier.`);
    } catch (err) {
      said.push(`${t.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return said;
}

/** ZMAP files start with comments (!) and a header line starting with @. */
function looksLikeZmap(text: string): boolean {
  for (const line of text.slice(0, 4000).split(/\r?\n/)) {
    const l = line.trim();
    if (l === '' || l.startsWith('!')) continue;
    return l.startsWith('@');
  }
  return false;
}
