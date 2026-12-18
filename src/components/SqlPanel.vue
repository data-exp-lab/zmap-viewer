<script setup lang="ts">
/**
 * SQL (DuckDB) over the layers' tables: each loaded data layer's table and each point layer's
 * points. What can be done with a result (add it as points, holes or a table, and so on) comes from
 * plugins' result actions.
 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { basicSetup, EditorView } from 'codemirror';
import { keymap } from '@codemirror/view';
import { Compartment, Prec } from '@codemirror/state';
import { sql, type SQLNamespace } from '@codemirror/lang-sql';
import { oneDark } from '@codemirror/theme-one-dark';
import { cellValue, fromArrow, type ColumnTable } from '@data-exp-lab/tables';
import type { SqlResult, SqlResultAction, ViewerContext } from '../plugins/types';
import { tablesNamed } from '../sql/resultActions';
import { catalog, columnSummary, sqlIdentifier, tablesFor, type CatalogTable } from '../sql/catalog';
import { CollapsibleContent, CollapsibleRoot, CollapsibleTrigger, SplitterGroup, SplitterPanel, SplitterResizeHandle } from 'reka-ui';
import type { SqlDatabase } from '../sql/database';
import { sharedDatabase } from '../sql/shared';
import { useScriptBuffer } from './scriptBuffer';
import { editorRequest, requestedText, takeEditorRequest } from './editorRequests';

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
/** A result as a table (a row per row), or as cards (a card per row: for Describe, a card per column). */
const layout = ref<'table' | 'cards'>('table');
let database: SqlDatabase | null = null;
let view: EditorView | null = null;
const buffer = useScriptBuffer(props.ctx, 'sql', () => view);
const { current: openId, list: savedScripts } = buffer;
let runWhenReady = false;
/** Text sent from the layer tree's menu: shown in the scratch buffer. */
function takeRequest(): void {
  if (!view) return;
  const r = takeEditorRequest('sql');
  if (!r) return;
  buffer.show(null);
  const text = requestedText(view.state.doc.toString(), r);
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: text.length } });
  if (state.value === 'ready') void run();
  else runWhenReady = true;
}
watch(editorRequest, takeRequest);
/** The first modifier that uses the open query: its inputs stand for their tables when the query runs here. */
const boundBy = computed(() => {
  const id = openId.value;
  const found = id ? Object.values(props.ctx.doc.value.modifiers).find((m) => m.op === 'sql' && m.script === id) : undefined;
  return found && Object.keys(found.inputs).length ? found : null;
});
const themeSlot = new Compartment();
/** Not editable while the engine loads. */
const editableSlot = new Compartment();
const schemaSlot = new Compartment();

function currentTables(): CatalogTable[] {
  const engine = props.ctx.engine();
  return engine ? catalog(engine.tableSource()) : [];
}

function schema(list: readonly CatalogTable[]): SQLNamespace {
  return Object.fromEntries(list.map((t) => [t.name, t.columns.map((c) => c.name)]));
}

/** Brings the database's tables up to date with the layers (large ones when `query` names them); the editor completes their names. */
async function refreshTables(query = ''): Promise<void> {
  const list = currentTables();
  tables.value = list;
  view?.dispatch({ effects: schemaSlot.reconfigure(sql({ schema: schema(list), upperCaseKeywords: true })) });
  if (database) await database.sync(tablesFor(list, query, database.names));
}

/**
 * The table of the layer being looked at (the first selected): its own, or for a hole its set's
 * lithology (or header). Otherwise the first table.
 */
function focusTable(list: readonly CatalogTable[]): CatalogTable | undefined {
  const engine = props.ctx.engine();
  const id = props.ctx.doc.value.selectedLayers[0];
  if (engine && id) {
    const own = list.find((t) => t.layer === id);
    const group = engine.status.layers.find((l) => l.id === id)?.group?.id;
    if (group) {
      const set = list.filter((t) => engine.status.layers.find((l) => l.id === t.layer)?.group?.id === group);
      const pick = set.find((t) => t.name.endsWith('_lithology')) ?? set[0];
      if (pick) return pick;
    }
    if (own) return own;
  }
  return list[0];
}

function starter(list: readonly CatalogTable[]): string {
  const t = focusTable(list);
  if (!t) return '-- Show a point layer (such as Synthetic samples) and it becomes a table here.\n';
  const category = t.columns.find((c) => c.type === 'category' && (c.categories ?? 0) <= 50 && !/id$/i.test(c.name));
  const number = t.columns.find((c) => c.type === 'number' && !['x', 'y', 'z', 'from', 'to', 'depth', 'i', 'j', 'line', 'seq', 'lon', 'lat'].includes(c.name.toLowerCase()));
  if (category && number) {
    return `-- ${t.label}\nSELECT "${category.name}", count(*) AS n, avg("${number.name}") AS mean_${number.name.replace(/\W/g, '_').toLowerCase()}\nFROM ${t.name}\nGROUP BY ALL\nORDER BY n DESC;\n`;
  }
  return `-- ${t.label}\nSELECT * FROM ${t.name} LIMIT 100;\n`;
}

/** The editor's text, kept for the tables list (tables the query names show their columns). */
const queryText = ref('');
/** The starter last put in: while the editor still holds it, a new selection replaces it. */
let lastStarter = '';
const named = computed(() => new Set(queryText.value.toLowerCase().match(/[a-z_][a-z0-9_]*/g) ?? []));
/** Tables opened or closed by hand; the rest are open when the query names them. */
const opened = ref(new Map<string, boolean>());
const isOpen = (name: string): boolean => opened.value.get(name) ?? named.value.has(name);
function setOpen(name: string, open: boolean): void {
  opened.value = new Map(opened.value).set(name, open);
}

/** Lets a table or column be dragged into the query; the editor puts it where it is dropped. */
function dragText(e: DragEvent, text: string): void {
  e.dataTransfer?.setData('text/plain', text);
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
}

watch(
  () => props.ctx.doc.value.selectedLayers[0],
  () => {
    if (!view || openId.value !== null || view.state.doc.toString() !== lastStarter) return;
    const list = currentTables();
    tables.value = list;
    lastStarter = starter(list);
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: lastStarter } });
  },
);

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
    const inputs = given === undefined ? (boundBy.value?.inputs ?? {}) : {};
    await refreshTables(`${text}\n${Object.values(inputs).join(' ')}`);
    result.value = await fromArrow(await database.run(new Map(), inputs, text));
    resultQuery.value = text;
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
  // Whole numbers are often ids: shown whole. Others to 7 significant digits.
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(7)));
  // Text that is a long decimal (DuckDB's SUMMARIZE gives its statistics as text) reads as a number.
  return /^-?\d+\.\d{8,}$/.test(v) ? String(Number(Number(v).toPrecision(7))) : v;
}

/** The query the result came from, for result actions. */
const resultQuery = ref('');
const actions = computed(() => props.ctx.sqlResultActions());
const sqlResult = computed<SqlResult | null>(() => {
  const r = result.value;
  if (!r) return null;
  return { table: r, query: resultQuery.value, tables: tablesNamed(resultQuery.value, tables.value.map((t) => t.name)) };
});
function unavailable(a: SqlResultAction): string | null {
  return sqlResult.value ? (a.unavailable?.(sqlResult.value, props.ctx) ?? null) : 'Run a query first.';
}
async function runAction(a: SqlResultAction): Promise<void> {
  if (!sqlResult.value) return;
  try {
    const said = await a.run(sqlResult.value, props.ctx);
    if (said) message.value = said;
  } catch (err) {
    message.value = err instanceof Error ? err.message : String(err);
  }
}

onMounted(async () => {
  if (!host.value) return;
  const list = currentTables();
  tables.value = list;
  lastStarter = starter(list);
  queryText.value = lastStarter;
  view = new EditorView({
    parent: host.value,
    doc: lastStarter,
    extensions: [
      basicSetup,
      EditorView.updateListener.of((u) => {
        if (!u.docChanged) return;
        queryText.value = u.state.doc.toString();
        buffer.edited();
      }),
      schemaSlot.of(sql({ schema: schema(list), upperCaseKeywords: true })),
      themeSlot.of(props.ctx.theme.value === 'dark' ? oneDark : []),
      editableSlot.of(EditorView.editable.of(state.value !== 'loading')),
      Prec.highest(keymap.of([{ key: 'Mod-Enter', run: () => (void run(), true) }, { key: 'Shift-Enter', run: () => (void run(), true) }])),
    ],
  });
  buffer.takeRequest();
  takeRequest();
  try {
    database = await sharedDatabase();
    await refreshTables();
    state.value = 'ready';
    if (runWhenReady) {
      runWhenReady = false;
      void run();
    }
  } catch (err) {
    state.value = 'failed';
    message.value = `DuckDB could not load: ${err instanceof Error ? err.message : String(err)}`;
  }
});

// Layers that load or change while the panel is open become (new) tables.
watch(
  () => [props.ctx.status.value?.layers, props.ctx.status.value?.tables],
  () => {
    if (state.value === 'ready') void refreshTables().catch((err: unknown) => (message.value = String(err)));
  },
);

watch(state, (s) => view?.dispatch({ effects: editableSlot.reconfigure(EditorView.editable.of(s !== 'loading')) }));

watch(
  () => props.ctx.theme.value,
  (t) => view?.dispatch({ effects: themeSlot.reconfigure(t === 'dark' ? oneDark : []) }),
);

onBeforeUnmount(() => {
  buffer.flush();
  view?.destroy();
  // The database is the page's: modifiers use it too.
  database = null;
});
</script>

<template>
  <section class="sql" aria-label="SQL">
    <header>
      <span class="state">{{ state === 'loading' ? 'loading DuckDB…' : state === 'running' ? 'running…' : state === 'failed' ? 'unavailable' : '' }}</span>
      <select class="buffer" aria-label="Query" title="A saved query, or the scratch buffer" :value="openId ?? ''" @change="buffer.show(($event.target as HTMLSelectElement).value || null)">
        <option value="">Scratch</option>
        <option v-for="s in savedScripts" :key="s.id" :value="s.id">{{ s.script.label }}</option>
      </select>
      <button v-if="openId === null" type="button" title="Save the editor as a named query, listed under Scripts" @click="buffer.saveAs()">Save as…</button>
      <span v-if="boundBy" class="bound" :title="Object.entries(boundBy.inputs).map(([n, t]) => `${n} = ${t}`).join(', ')">inputs as in “{{ boundBy.label }}”</span>
      <span class="spacer"></span>
      <button type="button" :disabled="state !== 'ready'" title="Run the query (Ctrl+Enter)" @click="run()">Run</button>
      <button
        v-for="a in actions"
        :key="a.id"
        type="button"
        :disabled="unavailable(a) !== null"
        :title="unavailable(a) ?? a.description ?? a.title"
        @click="runAction(a)"
      >
        {{ a.title }}
      </button>
    </header>
    <SplitterGroup direction="horizontal" auto-save-id="zv-sql-columns" class="panes">
    <SplitterPanel :default-size="40" :min-size="15" class="left">
    <SplitterGroup direction="vertical" auto-save-id="zv-sql-left">
    <SplitterPanel :default-size="65" :min-size="15" class="pane">
      <div class="editor-wrap" :class="{ loading: state === 'loading' }" :aria-busy="state === 'loading'">
        <div ref="host" class="editor"></div>
        <div v-if="state === 'loading'" class="veil" role="status"><span class="spin" aria-hidden="true"></span>Loading DuckDB…</div>
      </div>
    </SplitterPanel>
    <SplitterResizeHandle class="handle horizontal-handle" aria-label="Resize the editor and the tables" />
    <SplitterPanel :default-size="35" :min-size="10" class="pane">
      <ul class="tables" aria-label="Tables">
        <li v-for="t in tables" :key="t.name">
          <CollapsibleRoot :open="isOpen(t.name)" @update:open="(o: boolean) => setOpen(t.name, o)">
            <div class="table-row">
              <CollapsibleTrigger class="twisty" :aria-label="`Columns of ${t.name}`">▸</CollapsibleTrigger>
              <button type="button" class="name" title="Insert the table's name, or drag it into the query" draggable="true" @dragstart="dragText($event, sqlIdentifier(t.name))" @click="insert(sqlIdentifier(t.name))">
                <code>{{ t.name }}</code>
              </button>
              <span class="muted">{{ t.label }}, {{ t.rows.toLocaleString() }} rows, {{ t.columns.length }} columns</span>
              <span class="spacer"></span>
              <button type="button" class="link" :disabled="state !== 'ready'" title="Each column's type, count, nulls, range and distinct values (SUMMARIZE)" @click="describe(t)">
                Describe
              </button>
            </div>
            <CollapsibleContent>
              <ul class="columns" :aria-label="`Columns of ${t.name}`">
                <li v-for="c in t.columns" :key="c.name">
                  <button type="button" class="name" title="Insert the column's name, or drag it into the query" draggable="true" @dragstart="dragText($event, sqlIdentifier(c.name))" @click="insert(sqlIdentifier(c.name))">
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
    </SplitterPanel>
    </SplitterGroup>
    </SplitterPanel>
    <SplitterResizeHandle class="handle vertical-handle" aria-label="Resize the query and the result" />
    <SplitterPanel :default-size="60" :min-size="20" class="right">
      <p v-if="message" class="message" :class="{ error: !message.startsWith('Added') }">{{ message }}</p>
      <template v-if="result">
        <p class="muted summary">
          <template v-if="ranText"><code>{{ ranText }}</code> · </template>{{ result.rows.toLocaleString() }} rows<template v-if="result.rows > shownRows">, first {{ shownRows }} shown</template> · {{ Math.round(elapsed) }} ms
          <template v-if="result.skipped.length"> · not shown: {{ result.skipped.join(', ') }}</template>
          <span class="spacer"></span>
          <span class="layout" role="group" aria-label="Show the result as">
            <button type="button" :aria-pressed="layout === 'table'" title="A row per row" @click="layout = 'table'">Table</button>
            <button type="button" :aria-pressed="layout === 'cards'" title="A card per row; for Describe, a card per column" @click="layout = 'cards'">Cards</button>
          </span>
        </p>
        <div v-if="layout === 'cards'" class="cards">
          <dl v-for="row in shownRows" :key="row" class="card">
            <template v-for="(c, k) in result.columns" :key="c.name">
              <dt>{{ c.name }}</dt>
              <dd :class="c.type">{{ formatCell(result, k, row - 1) }}</dd>
            </template>
          </dl>
        </div>
        <div v-else class="grid">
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
    </SplitterPanel>
    </SplitterGroup>
  </section>
</template>

<style scoped>
.sql {
  height: 100%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  padding: 0.4rem 0.8rem 0.5rem;
  font-size: 0.85rem;
}

.panes {
  flex: 1;
  min-height: 0;
}

.pane {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.handle {
  background: transparent;
  flex: 0 0 auto;
}
.vertical-handle {
  width: 0.6rem;
}
.horizontal-handle {
  height: 0.5rem;
}
.handle:hover,
.handle[data-state='drag'] {
  background: var(--zv-rule);
  border-radius: 3px;
}

.summary {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  flex-wrap: wrap;
}

.layout button {
  font: inherit;
  font-size: 0.75rem;
  color: inherit;
  background: none;
  border: 1px solid var(--zv-rule);
  padding: 0 0.4rem;
  cursor: pointer;
}
.layout button:first-child {
  border-radius: 3px 0 0 3px;
}
.layout button:last-child {
  border-radius: 0 3px 3px 0;
  border-left: none;
}
.layout button[aria-pressed='true'] {
  background: var(--zv-active);
}

.cards {
  flex: 1;
  min-height: 0;
  overflow: auto;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
  gap: 0.4rem;
  align-content: start;
}

.card {
  margin: 0;
  padding: 0.35rem 0.5rem;
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 0.05rem 0.6rem;
  font-size: 0.78rem;
  font-variant-numeric: tabular-nums;
}
.card dt {
  color: var(--zv-muted);
}
.card dd {
  margin: 0;
  text-align: left;
  overflow-wrap: anywhere;
}
.card dt:first-of-type,
.card dt:first-of-type + dd {
  font-weight: 600;
  color: inherit;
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
  flex: 1;
  min-height: 0;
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
.buffer {
  font: inherit;
  font-size: 0.8rem;
  max-width: 14rem;
}
.bound {
  font-size: 0.75rem;
  opacity: 0.75;
}
/* While the engine loads, the editor is greyed out and cannot be typed in. */
.editor-wrap {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

.editor-wrap > .editor {
  flex: 1;
}

.editor-wrap.loading > .editor {
  opacity: 0.45;
  filter: grayscale(1);
  pointer-events: none;
}

.veil {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.6rem;
  font-weight: 600;
  background: color-mix(in srgb, var(--zv-panel-bg, #fff) 35%, transparent);
  border-radius: 4px;
  cursor: progress;
}

.veil .spin {
  width: 1.1rem;
  height: 1.1rem;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: zv-spin 0.8s linear infinite;
}

@keyframes zv-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .veil .spin {
    animation-duration: 3s;
  }
}
</style>
