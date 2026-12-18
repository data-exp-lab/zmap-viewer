/**
 * Columns as an Apache Arrow table, the form DuckDB, deck.gl (through GeoArrow layers), pyarrow
 * and polars all read. Number values and category codes are used as they are, not copied; empty
 * values become Arrow nulls. apache-arrow loads on first use.
 */
import type { Table } from 'apache-arrow';
import type { Column, ColumnTable } from './columns.ts';

/** A validity bitmap (bit set: has a value), or undefined when every row has one. */
function validity(rows: number, has: (row: number) => boolean): { bitmap?: Uint8Array; nulls: number } {
  let nulls = 0;
  const bitmap = new Uint8Array(Math.ceil(rows / 8));
  for (let r = 0; r < rows; r++) {
    if (has(r)) bitmap[r >> 3] |= 1 << (r & 7);
    else nulls++;
  }
  return nulls === 0 ? { nulls } : { bitmap, nulls };
}

export async function toArrow(table: ColumnTable): Promise<Table> {
  const arrow = await import('apache-arrow');
  const vectors: Record<string, import('apache-arrow').Vector> = {};
  for (const column of table.columns) vectors[column.name] = toVector(arrow, column, table.rows);
  return new arrow.Table(vectors);
}

function toVector(arrow: typeof import('apache-arrow'), column: Column, rows: number): import('apache-arrow').Vector {
  if (column.type === 'number') {
    const { bitmap, nulls } = validity(rows, (r) => Number.isFinite(column.values[r]));
    return arrow.makeVector(arrow.makeData({ type: new arrow.Float64(), length: rows, data: column.values, nullBitmap: bitmap, nullCount: nulls }));
  }
  const { bitmap, nulls } = validity(rows, (r) => column.codes[r] >= 0);
  const dictionary = arrow.vectorFromArray(column.categories, new arrow.Utf8());
  const type = new arrow.Dictionary(new arrow.Utf8(), new arrow.Int32());
  return arrow.makeVector(arrow.makeData({ type, length: rows, data: column.codes, dictionary, nullBitmap: bitmap, nullCount: nulls }));
}
