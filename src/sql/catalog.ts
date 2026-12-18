/**
 * The tables a SQL query can read: every layer's, from {@link layerTables} (the same rows Python
 * reads).
 */
import type { Column } from '@data-exp-lab/tables';
import { layerTables, type ColumnShape, type LayerTable, type LayerTableSource } from '../data/layerTables';

export { pointsTable } from '../data/layerTables';
export type CatalogSource = LayerTableSource;
export type CatalogTable = LayerTable;

/** Every table there is now, with names unique among them. */
export const catalog = (source: CatalogSource): CatalogTable[] => layerTables(source);

/**
 * The tables to hold in the database for a query: the small ones always, a large one only when
 * the query names it (or it is held already, so it is not put in again for each query).
 */
export function tablesFor(list: readonly CatalogTable[], query: string, held: readonly string[]): Map<string, ReturnType<CatalogTable['table']>> {
  const words = new Set(query.toLowerCase().match(/[a-z_][a-z0-9_]*/g) ?? []);
  const keep = new Set(held);
  return new Map(list.filter((t) => t.eager || words.has(t.name) || keep.has(t.name)).map((t) => [t.name, t.table()]));
}

/** A name as SQL: bare when it is a plain identifier, otherwise double-quoted. */
export function sqlIdentifier(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `"${name.replace(/"/g, '""')}"`;
}

/** What a column holds, in a few characters: `number`, or `category` and how many values. */
export function columnSummary(c: ColumnShape | Column): string {
  if (c.type === 'number') return 'number';
  const n = typeof c.categories === 'number' ? c.categories : (c.categories?.length ?? 0);
  return `category, ${n.toLocaleString('en-US')} values`;
}
