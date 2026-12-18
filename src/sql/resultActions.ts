/**
 * What can be done with a SQL result: the SQL plugin's own result actions. Plugins contribute
 * more (`ViewerPlugin.sqlResultActions`), and the SQL panel shows them all as buttons.
 */
import { detectColumns } from '@data-exp-lab/formats';
import { detectRoles, type ColumnTable } from '@data-exp-lab/tables';
import type { Modifier, ModifierOutputKind } from '../model/document';
import { newModifier } from '../model/modifiers';
import { tableToCsv } from '../modifiers/output';
import type { SqlResult, SqlResultAction, ViewerContext } from '../plugins/types';

/** The tables of `names` a query mentions (as words; a mention in a comment counts too). */
export function tablesNamed(query: string, names: readonly string[]): string[] {
  const words = new Set(query.toLowerCase().match(/[a-z_][a-z0-9_]*/g) ?? []);
  return names.filter((n) => words.has(n.toLowerCase()));
}

/** Why a result cannot be points: null when it can (x, y or lon, lat, and z columns of numbers). */
export function pointsUnavailable(table: ColumnTable, hasCrs: boolean): string | null {
  if (table.rows === 0) return 'The result has no rows.';
  const roles = detectRoles(table.columns.filter((c) => c.type === 'number').map((c) => c.name));
  if (!roles.z) return 'Points need a z (or elevation) column of numbers.';
  if (roles.x && roles.y) return null;
  if (roles.lon && roles.lat) return hasCrs ? null : 'Longitude and latitude need the dataset’s coordinate system.';
  return 'Points need x and y (or lon and lat) columns of numbers.';
}

/** Why a result cannot be holes: null when it has a hole id column. */
export function holesUnavailable(table: ColumnTable): string | null {
  if (table.rows === 0) return 'The result has no rows.';
  return detectColumns(table.columns.map((c) => c.name)).hole === undefined ? 'Holes need a hole id column (such as hole, well, api or id).' : null;
}

/** An id for something new, from a stem: unused by layers, tables and modifiers. */
function freshId(ctx: ViewerContext, stem: string): string {
  const taken = new Set([
    ...(ctx.status.value?.layers.flatMap((l) => [l.id, l.group?.id ?? '']) ?? []),
    ...(ctx.status.value?.tables.map((t) => t.id) ?? []),
    ...Object.keys(ctx.doc.value.modifiers),
  ]);
  let n = 1;
  while (taken.has(`${stem}_${n}`)) n++;
  return `${stem}_${n}`;
}

/** Asks for a name, offering one; null when cancelled. */
async function askId(ctx: ViewerContext, title: string, stem: string): Promise<string | null> {
  const id = await ctx.commands.prompt({
    title,
    value: freshId(ctx, stem),
    ok: 'Add',
    validate: (v) => (/^[A-Za-z0-9_-]{1,64}$/.test(v.trim()) ? '' : 'Use 1 to 64 letters, digits, _ and -.'),
  });
  return id === null ? null : id.trim();
}

function putAs(kind: ModifierOutputKind, title: string): (r: SqlResult, ctx: ViewerContext) => Promise<string | void> {
  return async (r, ctx) => {
    const engine = ctx.engine();
    if (!engine) return;
    const id = await askId(ctx, title, 'sql_result');
    if (id === null) return;
    const made = engine.putFromTable(id, id, { kind, schema: null, crs: null }, r.table);
    return `Added ${id}: ${made.summary}${made.warnings.length ? ` ${made.warnings.slice(0, 3).join(' ')}` : ''}`;
  };
}

export const ADD_AS_POINTS: SqlResultAction = {
  id: 'add-points',
  title: 'Add as points',
  description: 'Add the rows to the scene as points: x, y (or lon, lat) and z columns; the others are channels to color by.',
  unavailable: (r, ctx) => pointsUnavailable(r.table, Boolean(ctx.engine()?.sceneTransform)),
  run: putAs('points', 'Name the points'),
};

export const ADD_AS_HOLES: SqlResultAction = {
  id: 'add-holes',
  title: 'Add as holes',
  description: 'Add the rows as drilled holes, their columns read as hole CSVs are: hole id, position, depths and properties.',
  unavailable: (r) => holesUnavailable(r.table),
  run: putAs('holes', 'Name the holes'),
};

export const ADD_AS_TABLE: SqlResultAction = {
  id: 'add-table',
  title: 'Add as table',
  description: 'Keep the result as a table, for SQL, Python and modifiers.',
  unavailable: (r) => (r.table.columns.length === 0 ? 'The result has no columns.' : null),
  run: putAs('table', 'Name the table'),
};

export const MAKE_MODIFIER: SqlResultAction = {
  id: 'make-modifier',
  title: 'Make a modifier',
  description: 'A modifier that runs this query again whenever the tables it reads change; its output is a table, which you can make points or holes.',
  unavailable: (r) => (r.tables.length === 0 ? 'The query reads no layer’s table.' : null),
  run: (r, ctx) => {
    const m: Modifier = {
      label: 'SQL result',
      op: 'sql',
      inputs: Object.fromEntries(r.tables.map((t) => [t, t])),
      query: r.query,
      script: null,
      as: { kind: 'table', schema: null, crs: null },
      enabled: true,
    };
    const { id, changes } = newModifier(ctx.doc.value, m, ctx.status.value?.tables.map((t) => t.id) ?? []);
    ctx.store.apply(changes, 'ui');
    ctx.workspace.open('modifiers');
    return `Made the modifier ${id}; it is in the Modifiers panel.`;
  },
};

export const DOWNLOAD_CSV: SqlResultAction = {
  id: 'download-csv',
  title: 'Download CSV',
  description: 'Save the result as a CSV file.',
  unavailable: (r) => (r.table.columns.length === 0 ? 'The result has no columns.' : null),
  run: (r) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([tableToCsv(r.table)], { type: 'text/csv' }));
    a.download = 'sql-result.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  },
};

export const SQL_RESULT_ACTIONS: readonly SqlResultAction[] = [ADD_AS_POINTS, ADD_AS_HOLES, ADD_AS_TABLE, MAKE_MODIFIER, DOWNLOAD_CSV];
