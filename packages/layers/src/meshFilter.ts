/** Which features of a mesh layer are shown: conditions on the columns of its table, all of which must hold. */
import type { Column, ColumnTable } from '@data-exp-lab/tables';

/** A category column's value is one of `values`, or a numeric column's lies in `range` (either end may be open). */
export type MeshCondition = { property: string; values: string[] } | { property: string; range: [number | null, number | null] };

export const MAX_MESH_CONDITIONS = 8;

export interface MeshFilterResult {
  /** Whether the feature at this table row is shown. */
  keeps: (row: number) => boolean;
  /** Columns named by conditions the table cannot apply: it has no such column of that type. */
  unknown: string[];
}

/** Null when the condition does not apply to the column. An empty cell matches no value and no bound. */
function conditionTest(condition: MeshCondition, column: Column | undefined): ((row: number) => boolean) | null {
  if ('values' in condition) {
    if (column?.type !== 'category') return null;
    const wanted = new Set(condition.values);
    const codes = new Set(column.categories.flatMap((name, code) => (wanted.has(name) ? [code] : [])));
    return (row) => codes.has(column.codes[row]);
  }
  if (column?.type !== 'number') return null;
  const [low, high] = condition.range;
  if (low === null && high === null) return () => true;
  return (row) => {
    const v = column.values[row];
    return Number.isFinite(v) && (low === null || v >= low) && (high === null || v <= high);
  };
}

/** A condition that does not apply matches everything. */
export function meshFilter(filter: readonly MeshCondition[] | null, table: ColumnTable | null): MeshFilterResult {
  const tests: ((row: number) => boolean)[] = [];
  const unknown: string[] = [];
  for (const condition of filter ?? []) {
    const column = table?.columns.find((c) => c.name === condition.property);
    const test = conditionTest(condition, column);
    if (test) tests.push(test);
    else unknown.push(condition.property);
  }
  return { keeps: (row) => tests.every((t) => t(row)), unknown };
}
