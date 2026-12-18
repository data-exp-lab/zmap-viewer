<script lang="ts">
import { ref as moduleRef } from 'vue';
/** The modifier open in the panel: kept while the panel is away. */
const openModifier = moduleRef<string | null>(null);
</script>

<script setup lang="ts">
/**
 * Modifiers: queries over named tables, each made into a table, points or holes (#81). New ones
 * start from a template; a query can move into a script, and one script can serve several
 * modifiers with different tables. CSV files dropped here (or opened) come in as tables.
 */
import { computed, ref } from 'vue';
import type { Modifier, ModifierOutputKind } from '../model/document';
import { INPUT_NAME } from '../model/document';
import { deleteModifier, duplicateModifier, modifiersUsing, newModifier, queryToScript, setModifier } from '../model/modifiers';
import { scriptsOf } from '../model/scripts';
import { layerTables } from '../data/layerTables';
import { readTableFile, TABLE_FILE } from '../data/tableFiles';
import { CRS_CHOICES } from '../geo/crsChoices';
import type { ModifierTemplate } from '../modifiers/templates';
import type { ViewerContext } from '../plugins/types';
import { openScript } from './scriptBuffer';

const props = defineProps<{ ctx: ViewerContext }>();
const doc = computed(() => props.ctx.doc.value);
const status = computed(() => props.ctx.status.value);
const apply = (changes: Parameters<ViewerContext['actions']['apply']>[0]): void => props.ctx.actions.apply(changes);
const el = (e: Event): HTMLInputElement => e.target as HTMLInputElement;

const tables = computed(() => {
  void status.value?.layers;
  void status.value?.tables;
  const engine = props.ctx.engine();
  return engine ? layerTables(engine.tableSource()) : [];
});
const rawTables = computed(() => status.value?.tables.filter((t) => t.origin === 'put') ?? []);
const list = computed(() => Object.entries(doc.value.modifiers).sort((a, b) => a[1].label.localeCompare(b[1].label)));
const ownScripts = computed(() => (current.value ? scriptsOf(doc.value, current.value.op) : []));
const LANGUAGE = { sql: 'SQL', python: 'Python' } as const;
/** Another language: a script of the old one cannot be used, so its text becomes the query. */
function setOp(op: Modifier['op']): void {
  const m = current.value;
  if (!m || m.op === op) return;
  const text = m.script ? (doc.value.scripts[m.script]?.text ?? m.query) : m.query;
  set({ op, script: null, query: text });
}
const templates = computed(() => props.ctx.modifierTemplates());
const schemas = computed(() => props.ctx.holeSchemas());

const selected = openModifier;
const current = computed(() => (selected.value ? (doc.value.modifiers[selected.value] ?? null) : null));
const runtime = computed(() => (selected.value ? status.value?.modifiers[selected.value] : undefined));
const message = ref('');

// A template being set up: the tables for its inputs.
const pending = ref<ModifierTemplate | null>(null);
const picks = ref<Record<string, string>>({});
function startTemplate(id: string): void {
  const t = templates.value.find((x) => x.id === id) ?? null;
  pending.value = t;
  message.value = '';
  picks.value = {};
  if (!t) return;
  // A good first guess: the tables read from files, in order.
  const raw = rawTables.value.map((r) => tables.value.find((x) => x.layer === r.id)?.name).filter((n): n is string => Boolean(n));
  t.inputs.forEach((input, k) => {
    const guess = raw[k] ?? (input.optional ? '' : (tables.value[0]?.name ?? ''));
    if (guess) picks.value[input.name] = guess;
  });
}
function createFromTemplate(): void {
  const t = pending.value;
  if (!t) return;
  try {
    const chosen = Object.fromEntries(
      Object.entries(picks.value)
        .filter(([, name]) => name)
        .map(([input, name]) => [input, tables.value.find((x) => x.name === name)!]),
    );
    const made = t.make(chosen, { holeSchemas: schemas.value });
    const inputs = Object.fromEntries(Object.entries(picks.value).filter(([, name]) => name));
    const m: Modifier = { ...made, op: t.op ?? 'sql', inputs, script: null, enabled: true };
    const { id, changes } = newModifier(doc.value, m, status.value?.tables.map((x) => x.id) ?? []);
    apply(changes);
    selected.value = id;
    pending.value = null;
  } catch (err) {
    message.value = err instanceof Error ? err.message : String(err);
  }
}

function set(patch: Partial<Modifier>): void {
  if (selected.value) apply(setModifier(doc.value, selected.value, patch));
}
function setAs(patch: Partial<Modifier['as']>): void {
  if (current.value) set({ as: { ...current.value.as, ...patch } });
}
function rename(text: string): void {
  const v = text.trim().slice(0, 200);
  if (v) set({ label: v });
}

/** The modifier's inputs, as rows to edit. */
function setInput(old: string, name: string, table: string): void {
  if (!current.value) return;
  const n = name.trim();
  if (!INPUT_NAME.test(n)) {
    message.value = `“${n}” is not a name a query can use: letters, digits and _, not starting with a digit.`;
    return;
  }
  message.value = '';
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries(current.value.inputs)) {
    if (k === old) next[n] = table;
    else if (k !== n) next[k] = v;
  }
  if (!(old in current.value.inputs)) next[n] = table;
  set({ inputs: next });
}
function removeInput(name: string): void {
  if (!current.value) return;
  const { [name]: _, ...rest } = current.value.inputs;
  set({ inputs: rest });
}
function addInput(): void {
  if (!current.value) return;
  let n = 1;
  while (`input_${n}` in current.value.inputs) n++;
  setInput(`input_${n}`, `input_${n}`, tables.value[0]?.name ?? '');
}

function useScript(value: string): void {
  if (!current.value) return;
  if (value === '') {
    const s = current.value.script ? doc.value.scripts[current.value.script] : null;
    set({ script: null, query: s?.text ?? current.value.query });
  } else set({ script: value });
}
function moveToScript(): void {
  if (!selected.value) return;
  const r = queryToScript(doc.value, selected.value);
  if (r) apply(r.changes);
}
function duplicate(): void {
  if (!selected.value) return;
  const r = duplicateModifier(doc.value, selected.value, status.value?.tables.map((x) => x.id) ?? []);
  if (!r) return;
  apply(r.changes);
  selected.value = r.id;
}
function remove(): void {
  if (!selected.value) return;
  apply(deleteModifier(doc.value, selected.value));
  selected.value = null;
}
const sharedWith = computed(() => (current.value?.script ? modifiersUsing(doc.value, current.value.script).filter((id) => id !== selected.value) : []));

// Tables from files.
const picker = ref<HTMLInputElement | null>(null);
const dragging = ref(false);
async function addFiles(files: Iterable<File>): Promise<void> {
  const engine = props.ctx.engine();
  if (!engine) return;
  message.value = '';
  const taken = new Set([...(status.value?.tables.map((t) => t.id) ?? []), ...Object.keys(doc.value.modifiers)]);
  for (const file of files) {
    try {
      const t = await readTableFile(file, taken);
      engine.putTable(t.id, t.label, t.table);
      taken.add(t.id);
    } catch (err) {
      message.value = err instanceof Error ? err.message : String(err);
    }
  }
}
function onPick(e: Event): void {
  const files = [...(el(e).files ?? [])];
  el(e).value = '';
  void addFiles(files);
}
function onDrop(e: DragEvent): void {
  dragging.value = false;
  const files = [...(e.dataTransfer?.files ?? [])].filter((f) => TABLE_FILE.test(f.name));
  if (files.length) void addFiles(files);
  else message.value = 'Drop .csv, .tsv or .txt files to read them as tables.';
}
function removeTable(id: string): void {
  props.ctx.engine()?.removeTable(id);
}
const tableNameOf = (id: string): string => tables.value.find((t) => t.layer === id)?.name ?? id;

const KINDS: { value: ModifierOutputKind; label: string }[] = [
  { value: 'table', label: 'Table' },
  { value: 'points', label: 'Points' },
  { value: 'holes', label: 'Holes' },
];
const STATE_LABEL = { waiting: 'waiting', running: 'running', done: 'done', error: 'error' } as const;
</script>

<template>
  <section class="modifiers" aria-label="Modifiers" @dragover.prevent="dragging = true" @dragleave="dragging = false" @drop.prevent="onDrop">
    <h3>Tables</h3>
    <p v-if="rawTables.length === 0" class="note">Drop CSV files here, or open them, to read them as tables for modifiers, SQL and Python (Python's put_table adds them too).</p>
    <ul v-else class="items">
      <li v-for="t in rawTables" :key="t.id">
        <code>{{ tableNameOf(t.id) }}</code>
        <span class="meta">{{ t.rows.toLocaleString() }} rows, {{ t.columns }} columns</span>
        <button type="button" class="x" :aria-label="`Remove ${t.label}`" title="Remove the table" @click="removeTable(t.id)">×</button>
      </li>
    </ul>
    <button type="button" @click="picker?.click()">Open table…</button>
    <input ref="picker" type="file" multiple accept=".csv,.tsv,.txt,text/csv" hidden @change="onPick" />

    <h3>Modifiers</h3>
    <ul v-if="list.length" class="items">
      <li v-for="[id, m] in list" :key="id" :class="{ on: id === selected }">
        <input type="checkbox" :checked="m.enabled" :aria-label="`Run ${m.label}`" @change="apply(setModifier(doc, id, { enabled: el($event).checked }))" />
        <button type="button" class="name" @click="selected = id === selected ? null : id">{{ m.label }}</button>
        <span class="state" :class="status?.modifiers[id]?.state">{{ STATE_LABEL[status?.modifiers[id]?.state ?? 'waiting'] }}</span>
      </li>
    </ul>
    <label class="row">
      <span>New</span>
      <select :value="pending?.id ?? ''" @change="startTemplate(el($event).value)">
        <option value="">choose…</option>
        <option v-for="t in templates" :key="t.id" :value="t.id" :title="t.description">{{ t.title }}</option>
      </select>
    </label>
    <div v-if="pending" class="box">
      <p class="note">{{ pending.description }}</p>
      <p v-if="pending.inputs.length === 0" class="note">It reads no tables: it makes all of its data.</p>
      <label v-for="input in pending.inputs" :key="input.name" class="row">
        <span>{{ input.label }}</span>
        <select v-model="picks[input.name]">
          <option v-if="input.optional" value="">none</option>
          <option v-for="t in tables" :key="t.name" :value="t.name" :title="t.label">{{ t.name }}</option>
        </select>
      </label>
      <div class="buttons">
        <button type="button" @click="createFromTemplate">Create</button>
        <button type="button" @click="pending = null">Cancel</button>
      </div>
    </div>
    <p v-if="message" class="error" role="alert">{{ message }}</p>

    <div v-if="current && selected" class="box editor">
      <label class="row">
        <span>Name</span>
        <input type="text" maxlength="200" :value="current.label" @change="rename(el($event).value)" />
      </label>
      <p class="note">
        Makes <code>{{ selected }}</code>
      </p>

      <label class="row">
        <span>Runs</span>
        <select :value="current.op" @change="setOp(el($event).value as Modifier['op'])">
          <option value="sql">SQL (DuckDB)</option>
          <option value="python">Python</option>
        </select>
      </label>
      <label class="row">
        <span>{{ current.op === 'sql' ? 'Query' : 'Script' }}</span>
        <select :value="current.script ?? ''" @change="useScript(el($event).value)">
          <option value="">its own</option>
          <option v-for="s in ownScripts" :key="s.id" :value="s.id">script: {{ s.script.label }}</option>
        </select>
      </label>
      <template v-if="current.script === null">
        <textarea class="query" spellcheck="false" rows="6" :value="current.query" @change="set({ query: el($event).value })"></textarea>
        <button type="button" title="Move the query into a script, which other modifiers can use too" @click="moveToScript">Make it a script</button>
      </template>
      <template v-else>
        <pre class="query">{{ doc.scripts[current.script]?.text ?? '(no such script)' }}</pre>
        <p v-if="sharedWith.length" class="note">Also used by {{ sharedWith.map((id) => doc.modifiers[id].label).join(', ') }}.</p>
        <button type="button" @click="openScript(ctx, current.script)">Edit in the {{ LANGUAGE[current.op] }} panel</button>
      </template>

      <fieldset>
        <legend>Inputs: names the {{ current.op === 'sql' ? 'query reads' : 'script gets as Table variables' }}, and their tables</legend>
        <div v-for="(table, name) in current.inputs" :key="name" class="row input">
          <input type="text" class="input-name" :value="name" spellcheck="false" :aria-label="`Name of ${table}`" @change="setInput(name, el($event).value, table)" />
          <select :value="table" :aria-label="`Table for ${name}`" @change="setInput(name, name, el($event).value)">
            <option v-if="!tables.some((t) => t.name === table)" :value="table">{{ table }} (not there)</option>
            <option v-for="t in tables" :key="t.name" :value="t.name" :title="t.label">{{ t.name }}</option>
          </select>
          <button type="button" class="x" :aria-label="`Remove ${name}`" @click="removeInput(name)">×</button>
        </div>
        <button type="button" @click="addInput">Add input</button>
      </fieldset>

      <label class="row">
        <span>Makes</span>
        <select :value="current.as.kind" @change="setAs({ kind: el($event).value as ModifierOutputKind })">
          <option v-for="k in KINDS" :key="k.value" :value="k.value">{{ k.label }}</option>
        </select>
      </label>
      <label v-if="current.as.kind === 'holes'" class="row">
        <span>Columns</span>
        <select :value="current.as.schema ?? ''" @change="setAs({ schema: el($event).value || null })">
          <option value="">found from their names</option>
          <option v-for="s in schemas" :key="s.id" :value="s.id">{{ s.title }}</option>
        </select>
      </label>
      <label v-if="current.as.kind !== 'table'" class="row">
        <span>x, y in</span>
        <input
          type="text"
          list="zv-modifier-crs"
          spellcheck="false"
          :value="current.as.crs ?? ''"
          :placeholder="current.as.kind === 'holes' ? 'the columns’ schema, or none' : 'scene coordinates'"
          @change="setAs({ crs: el($event).value.trim() || null })"
        />
        <datalist id="zv-modifier-crs">
          <option v-for="c in CRS_CHOICES" :key="c.code" :value="c.code">{{ c.label }}</option>
        </datalist>
      </label>

      <div role="status" class="status" :class="runtime?.state">
        <p>{{ runtime?.message ?? 'Not run yet.' }}</p>
        <ul v-if="runtime?.warnings.length" class="warnings">
          <li v-for="(w, k) in runtime.warnings.slice(0, 5)" :key="k">{{ w }}</li>
        </ul>
      </div>
      <div class="buttons">
        <button type="button" title="Another modifier with this query, for other tables" @click="duplicate">Duplicate</button>
        <button type="button" class="remove" @click="remove">Delete</button>
      </div>
    </div>
    <div v-if="dragging" class="drop">Drop CSV files to read them as tables</div>
  </section>
</template>

<style scoped>
.modifiers {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  padding: 0.6rem 0.75rem;
  font-size: 0.85rem;
}

h3 {
  margin: 0.4rem 0 0;
  font-size: 0.72rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  opacity: 0.7;
}

.items {
  list-style: none;
  margin: 0;
  padding: 0;
}

.items li {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.12rem 0.2rem;
  border-radius: 4px;
}

.items li.on {
  background: var(--zv-selected, rgba(80, 130, 220, 0.18));
}

.items .name {
  flex: 1;
  min-width: 0;
  text-align: left;
  background: none;
  border: none;
  padding: 0;
  font: inherit;
  color: inherit;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.meta,
.note,
.state {
  font-size: 0.75rem;
  opacity: 0.75;
}

.meta {
  flex: 1;
}

.note {
  margin: 0;
}

.state.error,
.status.error,
.error {
  color: var(--zv-error, #c0392b);
  opacity: 1;
}

.row {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}

.row > span {
  flex: none;
  min-width: 4.2rem;
}

.row select,
.row input[type='text'] {
  flex: 1;
  min-width: 0;
}

.row.input .input-name {
  flex: 0 1 5rem;
  width: 5rem;
  min-width: 0;
  font-family: var(--zv-mono, monospace);
}

.x {
  background: none;
  border: none;
  cursor: pointer;
  color: inherit;
  opacity: 0.7;
}

.box {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  padding: 0.5rem;
  border: 1px solid var(--zv-border, rgba(128, 128, 128, 0.35));
  border-radius: 6px;
}

.query {
  font-family: var(--zv-mono, monospace);
  font-size: 0.78rem;
  width: 100%;
  box-sizing: border-box;
  margin: 0;
  white-space: pre-wrap;
  max-height: 12rem;
  overflow: auto;
}

fieldset {
  /* Fieldsets are as wide as their content otherwise. */
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  border: 1px solid var(--zv-border, rgba(128, 128, 128, 0.35));
  border-radius: 6px;
  padding: 0.35rem 0.5rem 0.5rem;
}

legend {
  font-size: 0.75rem;
  opacity: 0.8;
}

.status p {
  margin: 0;
}

.warnings {
  margin: 0.2rem 0 0;
  padding-left: 1.1rem;
  font-size: 0.75rem;
}

.buttons {
  display: flex;
  gap: 0.4rem;
}

.drop {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  background: rgba(80, 130, 220, 0.15);
  border: 2px dashed rgba(80, 130, 220, 0.7);
  pointer-events: none;
}
</style>
