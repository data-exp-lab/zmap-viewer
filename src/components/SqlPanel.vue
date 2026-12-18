<script setup lang="ts">
/**
 * SQL (DuckDB) over the layers' tables: each loaded data layer's table and each point layer's
 * points. A result with positions can be added to the scene as a point layer.
 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { basicSetup, EditorView } from 'codemirror';
import { keymap } from '@codemirror/view';
import { Compartment, Prec } from '@codemirror/state';
import { sql, type SQLNamespace } from '@codemirror/lang-sql';
import { oneDark } from '@codemirror/theme-one-dark';
import { cellValue, detectRoles, fromArrow, type ColumnTable } from '@data-exp-lab/tables';
import type { ViewerContext } from '../plugins/types';
import { pointsFromTable } from '../data/pointTable';
import { catalog, columnSummary, sqlIdentifier, type CatalogTable } from '../sql/catalog';
import { CollapsibleContent, CollapsibleRoot, CollapsibleTrigger } from 'reka-ui';
import type { SqlDatabase } from '../sql/database';

const props = defineProps<{ ctx: ViewerContext }>();

/** Rows shown of a result; the rest are counted, and kept for adding as a layer. */
const SHOWN_ROWS = 200;

const host = ref<HTMLDivElement | null>(null);
const state = ref<'loading' | 'ready' | 'running' | 'failed'>('loading');
const message = ref('');
const tables = shallowRef<CatalogTable[]>([]);
const result = shallowRef<(ColumnTable & { skipped: string[] }) | null>(null);
const elapsed = ref(0);
/** A query run from a button rather than the editor, shown with its result. */
const ranText = ref('');
let database: SqlDatabase | null = null;
let view: EditorView | null = null;
let added = 0;
const themeSlot = new Compartment();
const schemaSlot = new Compartment();

function currentTables(): CatalogTable[] {
  const engine = props.ctx.engine();
  return engine ? catalog({ layers: engine.status.layers, dataTable: (id) => engine.dataTable(id), layerData: (id) => engine.layerData(id) }) : [];
}

function schema(list: readonly CatalogTable[]): SQLNamespace {
  return Object.fromEntries(list.map((t) => [t.name, t.table.columns.map((c) => c.name)]));
}

/** Brings the database's tables up to date with the layers; the editor completes their names. */
async function refreshTables(): Promise<void> {
  const list = currentTables();
  tables.value = list;
  view?.dispatch({ effects: schemaSlot.reconfigure(sql({ schema: schema(list), upperCaseKeywords: true })) });
  await database?.sync(new Map(list.map((t) => [t.name, t.table])));
}

function starter(list: readonly CatalogTable[]): string {
  const t = list[0];
  if (!t) return '-- Show a point layer (such as Synthetic samples) and it becomes a table here.\n';
  const category = t.table.columns.find((c) => c.type === 'category' && c.categories.length <= 50 && !/id$/i.test(c.name));
  const number = t.table.columns.find((c) => c.type === 'number' && !['x', 'y', 'z'].includes(c.name.toLowerCase()));
  if (category && number) {
    return `-- ${t.label}\nSELECT "${category.name}", count(*) AS n, avg("${number.name}") AS mean_${number.name.replace(/\W/g, '_').toLowerCase()}\nFROM ${t.name}\nGROUP BY ALL\nORDER BY n DESC;\n`;
  }
  return `SELECT * FROM ${t.name} LIMIT 100;\n`;
}

/** Puts `text` at the cursor (replacing a selection) and gives the editor the focus. */
function insert(text: string): void {
  if (!view) return;
  view.dispatch(view.state.replaceSelection(text));
  view.focus();
}

/** Each column's type, count, nulls and range, without touching the query being written. */
function describe(t: CatalogTable): void {
  void run(`SUMMARIZE ${sqlIdentifier(t.name)}`);
}

async function run(given?: string): Promise<void> {
  if (!view || !database || state.value !== 'ready') return;
  const text = given ?? view.state.doc.toString();
  if (!text.trim()) return;
  ranText.value = given ?? '';
  state.value = 'running';
  message.value = '';
  const start = performance.now();
  try {
    await refreshTables();
    result.value = await fromArrow(await database.query(text));
    elapsed.value = performance.now() - start;
  } catch (err) {
    result.value = null;
    message.value = err instanceof Error ? err.message : String(err);
  } finally {
    state.value = 'ready';
  }
}

const shownRows = computed(() => Math.min(result.value?.rows ?? 0, SHOWN_ROWS));

function formatCell(table: ColumnTable, column: number, row: number): string {
  const v = cellValue(table.columns[column], row);
  if (v === null) return '';
  return typeof v === 'number' ? String(Number(v.toPrecision(7))) : v;
}

/** Whether the result has positions: x, y (or lon, lat) and z columns, found by name. */
const placeable = computed(() => {
  const r = result.value;
  if (!r || r.rows === 0) return false;
  const roles = detectRoles(r.columns.filter((c) => c.type === 'number').map((c) => c.name));
  const flat = (roles.x && roles.y) || (roles.lon && roles.lat && props.ctx.engine()?.sceneTransform);
  return Boolean(flat && roles.z);
});

function addAsLayer(): void {
  const engine = props.ctx.engine();
  const r = result.value;
  if (!engine || !r) return;
  try {
    const { points, warnings } = pointsFromTable(r, {}, engine.sceneTransform);
    added++;
    const id = `sql_result_${added}`;
    engine.putLayer({ id, label: `SQL result ${added}`, kind: 'points' }, { kind: 'points', points });
    message.value = `Added ${points.elevations.length} points as "SQL result ${added}".${warnings.length ? ` ${warnings.join('; ')}.` : ''}`;
  } catch (err) {
    message.value = err instanceof Error ? err.message : String(err);
  }
}

onMounted(async () => {
  if (!host.value) return;
  const list = currentTables();
  tables.value = list;
  view = new EditorView({
    parent: host.value,
    doc: starter(list),
    extensions: [
      basicSetup,
      schemaSlot.of(sql({ schema: schema(list), upperCaseKeywords: true })),
      themeSlot.of(props.ctx.theme.value === 'dark' ? oneDark : []),
      Prec.highest(keymap.of([{ key: 'Mod-Enter', run: () => (void run(), true) }, { key: 'Shift-Enter', run: () => (void run(), true) }])),
    ],
  });
  try {
    // Its own chunk: DuckDB is fetched (from this site) when the panel first opens.
    const { openBrowserDatabase } = await import('../sql/browserDuckDB');
    database = await openBrowserDatabase();
    await refreshTables();
    state.value = 'ready';
  } catch (err) {
    state.value = 'failed';
    message.value = `DuckDB could not load: ${err instanceof Error ? err.message : String(err)}`;
  }
});

// Layers that load or change while the panel is open become (new) tables.
watch(
  () => props.ctx.status.value?.layers,
  () => {
    if (state.value === 'ready') void refreshTables().catch((err: unknown) => (message.value = String(err)));
  },
);

watch(
  () => props.ctx.theme.value,
  (t) => view?.dispatch({ effects: themeSlot.reconfigure(t === 'dark' ? oneDark : []) }),
);

onBeforeUnmount(() => {
  view?.destroy();
  void database?.close();
  database = null;
});
</script>

<template>
  <section class="sql" aria-label="SQL">
    <header>
      <span class="state">{{ state === 'loading' ? 'loading DuckDB…' : state === 'running' ? 'running…' : state === 'failed' ? 'unavailable' : '' }}</span>
      <span class="spacer"></span>
      <button type="button" :disabled="state !== 'ready'" title="Run the query (Ctrl+Enter)" @click="run()">Run</button>
      <button type="button" :disabled="!placeable" title="Add the result's rows to the scene as points (needs x, y and z columns, or lon, lat and z)" @click="addAsLayer">
        Add as layer
      </button>
    </header>
    <div class="left">
      <div ref="host" class="editor"></div>
      <ul class="tables" aria-label="Tables">
        <li v-for="t in tables" :key="t.name">
          <CollapsibleRoot>
            <div class="table-row">
              <CollapsibleTrigger class="twisty" :aria-label="`Columns of ${t.name}`">▸</CollapsibleTrigger>
              <button type="button" class="name" title="Insert the table's name" @click="insert(sqlIdentifier(t.name))">
                <code>{{ t.name }}</code>
              </button>
              <span class="muted">{{ t.label }}, {{ t.table.rows.toLocaleString() }} rows, {{ t.table.columns.length }} columns</span>
              <span class="spacer"></span>
              <button type="button" class="link" :disabled="state !== 'ready'" title="Each column's type, count, nulls, range and distinct values (SUMMARIZE)" @click="describe(t)">
                Describe
              </button>
            </div>
            <CollapsibleContent>
              <ul class="columns" :aria-label="`Columns of ${t.name}`">
                <li v-for="c in t.table.columns" :key="c.name">
                  <button type="button" class="name" title="Insert the column's name" @click="insert(sqlIdentifier(c.name))">
                    <code>{{ c.name }}</code>
                  </button>
                  <span class="badge" :class="c.type">{{ columnSummary(c) }}</span>
                </li>
              </ul>
            </CollapsibleContent>
          </CollapsibleRoot>
        </li>
        <li v-if="tables.length === 0" class="muted">No tables yet: shown point layers become tables.</li>
      </ul>
    </div>
    <div class="right">
      <p v-if="message" class="message" :class="{ error: !message.startsWith('Added') }">{{ message }}</p>
      <template v-if="result">
        <p class="muted summary">
          <template v-if="ranText"><code>{{ ranText }}</code> · </template>{{ result.rows.toLocaleString() }} rows<template v-if="result.rows > shownRows">, first {{ shownRows }} shown</template> · {{ Math.round(elapsed) }} ms
          <template v-if="result.skipped.length"> · not shown: {{ result.skipped.join(', ') }}</template>
        </p>
        <div class="grid">
          <table>
            <thead>
              <tr>
                <th v-for="c in result.columns" :key="c.name" :class="c.type" :title="columnSummary(c)">
                  {{ c.name }} <span class="type">{{ c.type === 'number' ? '#' : 'abc' }}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in shownRows" :key="row">
                <td v-for="(c, k) in result.columns" :key="c.name" :class="c.type">{{ formatCell(result, k, row - 1) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped>
.sql {
  height: 100%;
  box-sizing: border-box;
  display: grid;
  grid-template-columns: 2fr 3fr;
  grid-template-rows: auto 1fr;
  gap: 0.4rem 0.6rem;
  padding: 0.4rem 0.8rem 0.5rem;
  font-size: 0.85rem;
}

header {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: 0.4rem;
}

.spacer {
  flex: 1;
}

.state,
.muted {
  color: var(--zv-muted);
}

.left,
.right {
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.editor {
  flex: 1;
  min-height: 0;
  overflow: auto;
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
}

.editor :deep(.cm-editor) {
  height: 100%;
}

.tables {
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: 40%;
  overflow: auto;
  font-size: 0.78rem;
}

.table-row,
.columns li {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  min-width: 0;
}

.table-row .muted {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.twisty {
  font: inherit;
  color: var(--zv-muted);
  background: none;
  border: none;
  padding: 0 0.1rem;
  cursor: pointer;
  transition: transform 0.1s;
}

.twisty[data-state='open'] {
  transform: rotate(90deg);
}

.name,
.link {
  font: inherit;
  color: inherit;
  background: none;
  border: none;
  padding: 0;
  cursor: pointer;
}

.name:hover code {
  text-decoration: underline;
}

.link {
  color: var(--zv-link);
}

.link:disabled {
  color: var(--zv-muted);
  cursor: default;
}

.columns {
  list-style: none;
  margin: 0.1rem 0 0.3rem 1.3rem;
  padding: 0;
}

.badge {
  color: var(--zv-muted);
  font-size: 0.72rem;
}

th .type {
  color: var(--zv-muted);
  font-weight: normal;
  font-size: 0.7rem;
}

.message,
.summary {
  margin: 0;
  font-size: 0.8rem;
}

.message.error {
  color: var(--zv-error);
  white-space: pre-wrap;
}

.grid {
  flex: 1;
  min-height: 0;
  overflow: auto;
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
}

table {
  border-collapse: collapse;
  font-size: 0.78rem;
  font-variant-numeric: tabular-nums;
}

th,
td {
  padding: 0.1rem 0.5rem;
  border-bottom: 1px solid var(--zv-rule);
  white-space: nowrap;
  text-align: left;
}

th {
  position: sticky;
  top: 0;
  background: var(--zv-panel-bg);
}

.number {
  text-align: right;
}
</style>
