<script setup lang="ts">
import { computed, ref } from 'vue';
import type { LayerOrigin } from '../data/layerData';
import type { Change, ViewerDocument } from '../model/document';
import { ungroup } from '../model/layerGroups';
import { deleteScript } from '../model/scripts';
import Icon from './Icon.vue';
import { selectGroup, selectLayers, setOnLayers, type SelectMode } from '../model/layerSelection';
import type { EngineStatus } from '../scene/engine';
import LayerRow, { type Row } from './LayerRow.vue';
import { selectedTable } from './tableSelection';

/** Every layer, grouped by where it came from: visibility here, everything else in the properties panel. */
const props = defineProps<{ doc: ViewerDocument; status: EngineStatus }>();
const emit = defineEmits<{ apply: [changes: Change[]]; rename: [groupId: string]; openScript: [id: string]; renameScript: [id: string] }>();

/** The document's scripts, by name. */
/** Tables that are no layer's (opened from files, put in from Python, made by modifiers). */
const tables = computed(() => [...props.status.tables].sort((a, b) => a.label.localeCompare(b.label)));

function pickTable(id: string): void {
  selectedTable.value = id;
  if (props.doc.selectedLayers.length) emit('apply', [{ path: ['selectedLayers'], value: [] }]);
}

const scripts = computed(() => Object.entries(props.doc.scripts).sort((a, b) => a[1].label.localeCompare(b[1].label)));

/** Sections by where layers came from; kept fetches and modifiers' outputs are part of the dataset. */
const GROUPS: { origin: LayerOrigin; also?: LayerOrigin[]; label: string }[] = [
  { origin: 'dataset', also: ['fetched', 'derived'], label: 'Dataset' },
  { origin: 'put', label: 'Added' },
  { origin: 'bundled', label: 'Reference' },
  { origin: 'remote', label: 'Remote' },
];

/** A layer's row, or a collapsible group of rows (the holes of a hole set). */
type Item = { row: Row } | { group: { id: string; label: string }; rows: Row[]; all: boolean; some: boolean };

/** Groups shown open; they start closed, since a hole set can hold hundreds of holes. */
const open = ref(new Set<string>());
function toggleOpen(id: string): void {
  const next = new Set(open.value);
  if (!next.delete(id)) next.add(id);
  open.value = next;
}

function itemsOf(rows: Row[]): Item[] {
  const items: Item[] = [];
  const byGroup = new Map<string, Extract<Item, { group: unknown }>>();
  for (const row of rows) {
    const g = row.layer.group;
    if (!g) {
      items.push({ row });
      continue;
    }
    let item = byGroup.get(g.id);
    if (!item) {
      item = { group: g, rows: [], all: true, some: false };
      byGroup.set(g.id, item);
      items.push(item);
    }
    item.rows.push(row);
    item.all &&= row.visible;
    item.some ||= row.visible;
  }
  return items;
}

function rowOf(layer: EngineStatus['layers'][number]): Row | null {
  const s = props.doc.layers[layer.id];
  if (!s) return null;
  const remote = props.status.remote[layer.id]?.state;
  const busy = layer.data === 'loading' || remote?.status === 'loading' || remote?.status === 'planning';
  // A layer read feature by feature can be drawn in part and still have failed.
  const error = layer.data === 'error' || layer.progress ? layer.error : remote?.status === 'error' ? (remote.error ?? 'error') : '';
  const reading = layer.progress?.active ? layer.progress : null;
  const progress = reading ? `${reading.done} of ${reading.total}` : '';
  return { layer, visible: s.visible, busy: busy || reading !== null, error, progress, stacked: Boolean(props.doc.stacks[layer.id]?.length) };
}

/** The groups a person made: shown first, and their layers are not listed again under their origin. */
const userGroups = computed(() => {
  const byId = new Map(props.status.layers.map((l) => [l.id, l]));
  return props.doc.groups
    .map((g) => {
      const rows = g.layers.flatMap((id) => {
        const layer = byId.get(id);
        const row = layer && rowOf(layer);
        return row ? [row] : [];
      });
      return { group: { id: g.id, label: g.label }, rows, all: rows.length > 0 && rows.every((r) => r.visible), some: rows.some((r) => r.visible) };
    })
    .filter((g) => g.rows.length > 0);
});
const inUserGroup = computed(() => new Set(props.doc.groups.flatMap((g) => g.layers)));

const groups = computed(() =>
  GROUPS.map(({ origin, also, label }) => {
    const rows: Row[] = props.status.layers.flatMap((layer) => {
      if ((layer.origin !== origin && !also?.includes(layer.origin)) || inUserGroup.value.has(layer.id)) return [];
      const row = rowOf(layer);
      return row ? [row] : [];
    });
    return { origin, label, rows, items: itemsOf(rows), all: rows.length > 0 && rows.every((r) => r.visible), some: rows.some((r) => r.visible) };
  }).filter((g) => g.rows.length > 0),
);

const order = computed(() => [...userGroups.value.flatMap((g) => g.rows), ...groups.value.flatMap((g) => g.rows)].map((r) => r.layer.id));
const selected = computed(() => new Set(props.doc.selectedLayers));

function select(id: string, e: MouseEvent): void {
  const mode: SelectMode = e.shiftKey ? 'range' : e.ctrlKey || e.metaKey ? 'toggle' : 'replace';
  emit('apply', [{ path: ['selectedLayers'], value: selectLayers(props.doc.selectedLayers, order.value, id, mode) }]);
}

function pickGroup(rows: Row[], e: MouseEvent): void {
  const ids = rows.map((r) => r.layer.id);
  emit('apply', [{ path: ['selectedLayers'], value: selectGroup(props.doc.selectedLayers, ids, e.ctrlKey || e.metaKey ? 'toggle' : 'replace') }]);
}

function setVisible(ids: string[], visible: boolean): void {
  emit('apply', setOnLayers(ids, 'visible', visible));
}

const checked = (e: Event) => (e.target as HTMLInputElement).checked;
</script>

<template>
  <div class="layer-list" role="listbox" aria-multiselectable="true" aria-label="Layers">
    <section v-if="userGroups.length" class="group">
      <div class="group-head"><span>Groups</span></div>
      <template v-for="item in userGroups" :key="`user:${item.group.id}`">
        <div class="row subgroup" :class="{ selected: item.rows.every((r) => selected.has(r.layer.id)) }" :data-item="`group:${item.group.id}`">
          <input
            type="checkbox"
            :checked="item.all"
            :indeterminate="item.some && !item.all"
            :aria-label="`Show all of ${item.group.label}`"
            @change="setVisible(item.rows.map((r) => r.layer.id), checked($event))"
          />
          <button type="button" class="twisty" :aria-expanded="open.has(`user:${item.group.id}`)" :aria-label="`List the layers of ${item.group.label}`" @click="toggleOpen(`user:${item.group.id}`)">
            {{ open.has(`user:${item.group.id}`) ? '▾' : '▸' }}
          </button>
          <button
            type="button"
            class="name"
            :title="`${item.group.label}: ${item.rows.length} layers; click to pick them all, double-click to rename`"
            @click="pickGroup(item.rows, $event)"
            @dblclick="emit('rename', item.group.id)"
          >
            <span class="label">{{ item.group.label }}</span>
            <span class="count">{{ item.rows.length }}</span>
          </button>
          <button type="button" class="ungroup" :aria-label="`Ungroup ${item.group.label}`" title="Ungroup: the layers stay" @click="emit('apply', ungroup(doc, [item.group.id]))">×</button>
        </div>
        <template v-if="open.has(`user:${item.group.id}`)">
          <LayerRow
            v-for="r in item.rows"
            :key="r.layer.id"
            :row="r"
            :selected="selected.has(r.layer.id)"
            nested
            @pick="select(r.layer.id, $event)"
            @show="setVisible([r.layer.id], $event)"
          />
        </template>
      </template>
    </section>
    <section v-for="g in groups" :key="g.origin" class="group">
      <label class="group-head">
        <input
          type="checkbox"
          :checked="g.all"
          :indeterminate="g.some && !g.all"
          :title="`Show or hide all ${g.label.toLowerCase()} layers`"
          @change="setVisible(g.rows.map((r) => r.layer.id), checked($event))"
        />
        <span>{{ g.label }}</span>
      </label>
      <template v-for="item in g.items" :key="'row' in item ? item.row.layer.id : `group:${item.group.id}`">
        <LayerRow
          v-if="'row' in item"
          :row="item.row"
          :selected="selected.has(item.row.layer.id)"
          @pick="select(item.row.layer.id, $event)"
          @show="setVisible([item.row.layer.id], $event)"
        />
        <template v-if="'group' in item">
          <div class="row subgroup" :class="{ selected: item.rows.every((r) => selected.has(r.layer.id)) }" :data-item="`set:${item.group.id}`">
            <input
              type="checkbox"
              :checked="item.all"
              :indeterminate="item.some && !item.all"
              :aria-label="`Show all of ${item.group.label}`"
              @change="setVisible(item.rows.map((r) => r.layer.id), checked($event))"
            />
            <button type="button" class="twisty" :aria-expanded="open.has(item.group.id)" :aria-label="`List the layers of ${item.group.label}`" @click="toggleOpen(item.group.id)">
              {{ open.has(item.group.id) ? '▾' : '▸' }}
            </button>
            <button type="button" class="name" :title="`${item.group.label}: ${item.rows.length} layers; click to pick them all`" @click="pickGroup(item.rows, $event)">
              <span class="label">{{ item.group.label }}</span>
              <span class="count">{{ item.rows.length }}</span>
            </button>
          </div>
          <template v-if="open.has(item.group.id)">
            <LayerRow
              v-for="r in item.rows"
              :key="r.layer.id"
              :row="r"
              :selected="selected.has(r.layer.id)"
              nested
              @pick="select(r.layer.id, $event)"
              @show="setVisible([r.layer.id], $event)"
            />
          </template>
        </template>
      </template>
    </section>
    <section v-if="tables.length" class="group" aria-label="Tables">
      <div class="group-head"><span>Tables</span></div>
      <div
        v-for="t in tables"
        :key="`table:${t.id}`"
        class="row table"
        :class="{ selected: selectedTable === t.id && !doc.selectedLayers.length }"
        role="option"
        :aria-selected="selectedTable === t.id && !doc.selectedLayers.length"
        :data-item="`table:${t.id}`"
      >
        <Icon name="table" :size="13" class="lang" />
        <button type="button" class="name" :title="`${t.label}: ${t.rows.toLocaleString()} rows, ${t.columns} columns`" @click="pickTable(t.id)">
          <span class="label">{{ t.label }}</span>
          <span v-if="doc.stacks[t.id]?.length" class="stacked" title="Has modifiers">
            <Icon name="modifiers" :size="11" />
          </span>
          <span class="count">{{ t.rows.toLocaleString() }}</span>
        </button>
      </div>
    </section>
    <section v-if="scripts.length" class="group" aria-label="Scripts">
      <div class="group-head"><span>Scripts</span></div>
      <div v-for="[id, s] in scripts" :key="`script:${id}`" class="row script" :data-item="`script:${id}`">
        <Icon :name="s.language === 'sql' ? 'database' : 'python'" :size="13" class="lang" />
        <button
          type="button"
          class="name"
          :title="`${s.label} (${s.language === 'sql' ? 'SQL' : 'Python'}): click to open it, double-click to rename`"
          @click="emit('openScript', id)"
          @dblclick="emit('renameScript', id)"
        >
          <span class="label">{{ s.label }}</span>
        </button>
        <button type="button" class="ungroup" :aria-label="`Delete ${s.label}`" title="Delete the script" @click="emit('apply', deleteScript(doc, id))">×</button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.layer-list {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  max-height: 50vh;
  overflow-y: auto;
}

.group {
  display: flex;
  flex-direction: column;
}

.group-head {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.75rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  opacity: 0.75;
  cursor: pointer;
}

.row {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.05rem 0.25rem 0.05rem 0.9rem;
  border-radius: 3px;
}

.twisty {
  border: none;
  background: none;
  color: inherit;
  padding: 0;
  width: 0.8rem;
  cursor: pointer;
}

.count {
  margin-left: auto;
  opacity: 0.6;
  font-size: 0.75rem;
}

.row.selected {
  background: rgba(120, 170, 255, 0.28);
}

.name {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.1rem 0;
  border: none;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.lang {
  opacity: 0.7;
  flex: none;
}

.stacked {
  display: inline-flex;
  margin-left: 0.25rem;
  opacity: 0.65;
}

.ungroup {
  border: none;
  background: none;
  color: inherit;
  opacity: 0.5;
  padding: 0 0.2rem;
  cursor: pointer;
}
.ungroup:hover {
  opacity: 1;
}

.label {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

</style>
