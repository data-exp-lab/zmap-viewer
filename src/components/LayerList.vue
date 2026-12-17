<script setup lang="ts">
import { computed, ref } from 'vue';
import type { LayerOrigin } from '../data/layerData';
import type { Change, ViewerDocument } from '../model/document';
import { selectGroup, selectLayers, setOnLayers, type SelectMode } from '../model/layerSelection';
import type { EngineStatus } from '../scene/engine';
import LayerRow, { type Row } from './LayerRow.vue';

/** Every layer, grouped by where it came from: visibility here, everything else in the properties panel. */
const props = defineProps<{ doc: ViewerDocument; status: EngineStatus }>();
const emit = defineEmits<{ apply: [changes: Change[]] }>();

const GROUPS: { origin: LayerOrigin; label: string }[] = [
  { origin: 'dataset', label: 'Dataset' },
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

const groups = computed(() =>
  GROUPS.map(({ origin, label }) => {
    const rows: Row[] = props.status.layers.flatMap((layer) => {
      const s = props.doc.layers[layer.id];
      if (layer.origin !== origin || !s) return [];
      const remote = props.status.remote[layer.id]?.state;
      const busy = layer.data === 'loading' || remote?.status === 'loading' || remote?.status === 'planning';
      const error = layer.data === 'error' ? layer.error : remote?.status === 'error' ? (remote.error ?? 'error') : '';
      return [{ layer, visible: s.visible, busy, error }];
    });
    return { origin, label, rows, items: itemsOf(rows), all: rows.length > 0 && rows.every((r) => r.visible), some: rows.some((r) => r.visible) };
  }).filter((g) => g.rows.length > 0),
);

const order = computed(() => groups.value.flatMap((g) => g.rows.map((r) => r.layer.id)));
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
          <div class="row subgroup" :class="{ selected: item.rows.every((r) => selected.has(r.layer.id)) }">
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

.label {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

</style>
