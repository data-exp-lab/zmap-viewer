<script setup lang="ts">
/**
 * Which features of a mesh layer are shown: a condition per chosen column, ticked names for a
 * category column and a range for a numeric one.
 */
import { computed, ref } from 'vue';
import {
  ListboxContent,
  ListboxFilter,
  ListboxItem,
  ListboxRoot,
  NumberFieldInput,
  NumberFieldRoot,
  SelectContent,
  SelectItem,
  SelectItemText,
  SelectRoot,
  SelectTrigger,
  SelectValue,
  SelectViewport,
} from 'reka-ui';
import { MAX_MESH_CONDITIONS, type MeshCondition } from '@data-exp-lab/layers';
import type { ColumnSummary } from '@data-exp-lab/tables';
import { setCondition } from '../model/meshFilterEdit';

const props = defineProps<{
  columns: ColumnSummary[];
  filter: MeshCondition[] | null;
  shown: number;
  total: number;
  /** Columns the filter names that the table cannot apply. */
  unknown: string[];
}>();
const emit = defineEmits<{ change: [filter: MeshCondition[] | null] }>();

const NAMES_SHOWN = 500;

/** Columns picked here whose condition has nothing ticked or bounded, so the filter does not hold it. */
const drafts = ref<string[]>([]);
const searches = ref<Record<string, string>>({});

const rows = computed(() => {
  const filtered = (props.filter ?? []).map((c) => c.property);
  const names = [...filtered, ...drafts.value.filter((d) => !filtered.includes(d))];
  return names.map((property) => {
    const condition = props.filter?.find((c) => c.property === property);
    const column = props.columns.find((c) => c.name === property);
    const unknown = props.unknown.includes(property) || !column;
    const values = condition && 'values' in condition ? condition.values : [];
    const range = condition && 'range' in condition ? condition.range : [null, null];
    const search = (searches.value[property] ?? '').trim().toLowerCase();
    const names = column?.type === 'category' ? (column.categories ?? []).filter((n) => n.toLowerCase().includes(search)).sort((a, b) => a.localeCompare(b)) : [];
    return { property, column, unknown, values, range, names };
  });
});
const unused = computed(() => props.columns.filter((c) => !rows.value.some((r) => r.property === c.name)));

function add(property: unknown): void {
  if (typeof property === 'string') drafts.value = [...drafts.value, property];
}
function remove(property: string): void {
  drafts.value = drafts.value.filter((d) => d !== property);
  emit('change', setCondition(props.filter, property, null));
}
/** Keeps the column on screen when its last tick or bound goes. */
function change(property: string, condition: MeshCondition): void {
  if (!drafts.value.includes(property)) drafts.value = [...drafts.value, property];
  emit('change', setCondition(props.filter, property, condition));
}
function setValues(property: string, values: unknown): void {
  change(property, { property, values: values as string[] });
}
function setBound(property: string, range: (number | null)[], end: 0 | 1, value: number | undefined): void {
  const next: [number | null, number | null] = [range[0], range[1]];
  next[end] = value !== undefined && Number.isFinite(value) ? value : null;
  if (next[0] === range[0] && next[1] === range[1]) return;
  change(property, { property, range: next });
}

const format: Intl.NumberFormatOptions = { useGrouping: false, maximumFractionDigits: 12 };
const placeholder = (v: number | undefined): string => (v === undefined ? '' : String(Number(v.toPrecision(6))));
</script>

<template>
  <div class="filter">
    <div class="head">
      <span>Filter</span>
      <span class="count">{{ shown.toLocaleString() }} of {{ total.toLocaleString() }} shown</span>
    </div>

    <div v-for="r in rows" :key="r.property" class="condition">
      <div class="head">
        <strong>{{ r.property }}</strong>
        <button type="button" class="remove" :aria-label="`Remove the condition on ${r.property}`" title="Remove" @click="remove(r.property)">×</button>
      </div>
      <p v-if="r.unknown" class="note">The table has no such column of this type, so this condition hides nothing.</p>
      <ListboxRoot
        v-else-if="r.column?.type === 'category'"
        multiple
        highlight-on-hover
        :model-value="r.values"
        @update:model-value="setValues(r.property, $event)"
      >
        <ListboxFilter v-model="searches[r.property]" class="search" placeholder="Search names" :aria-label="`Search ${r.property}`" autocomplete="off" spellcheck="false" />
        <ListboxContent class="names" :aria-label="`${r.property} to show`">
          <ListboxItem v-for="name in r.names.slice(0, NAMES_SHOWN)" :key="name" :value="name" class="item">
            <span class="tick" aria-hidden="true">{{ r.values.includes(name) ? '☑' : '☐' }}</span>
            <span>{{ name }}</span>
          </ListboxItem>
          <p v-if="r.names.length === 0" class="note">No name matches.</p>
          <p v-else-if="r.names.length > NAMES_SHOWN" class="note">{{ (r.names.length - NAMES_SHOWN).toLocaleString() }} more: search to narrow.</p>
        </ListboxContent>
      </ListboxRoot>
      <div v-else class="range">
        <NumberFieldRoot
          v-for="end in [0, 1] as const"
          :key="end"
          :model-value="r.range[end]"
          :step-snapping="false"
          :format-options="format"
          disable-wheel-change
          class="number"
          @update:model-value="setBound(r.property, r.range, end, $event)"
        >
          <NumberFieldInput
            :aria-label="`${end === 0 ? 'Lowest' : 'Highest'} ${r.property} shown`"
            :placeholder="placeholder(r.column?.range?.[end])"
          />
        </NumberFieldRoot>
      </div>
    </div>

    <SelectRoot v-if="unused.length && rows.length < MAX_MESH_CONDITIONS" :key="rows.length" @update:model-value="add">
      <SelectTrigger class="trigger" aria-label="Filter by a column">
        <SelectValue placeholder="Filter by…" />
      </SelectTrigger>
      <SelectContent class="options" position="popper">
        <SelectViewport>
          <SelectItem v-for="c in unused" :key="c.name" :value="c.name" class="item">
            <SelectItemText>{{ c.name }}</SelectItemText>
          </SelectItem>
        </SelectViewport>
      </SelectContent>
    </SelectRoot>
  </div>
</template>

<style scoped>
.filter,
.condition {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}
.condition {
  border-left: 2px solid var(--zv-rule);
  padding-left: 0.4rem;
}
.head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 0.5rem;
}
.count,
.note {
  margin: 0;
  font-size: 0.75rem;
  opacity: 0.7;
}
.remove {
  cursor: pointer;
}
.search {
  width: 100%;
  box-sizing: border-box;
}
.names {
  max-height: 11rem;
  overflow-y: auto;
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
  margin-top: 0.2rem;
}
.item {
  display: flex;
  gap: 0.35rem;
  padding: 0.1rem 0.35rem;
  cursor: pointer;
  overflow-wrap: anywhere;
}
.item[data-highlighted] {
  background: color-mix(in srgb, currentColor 14%, transparent);
}
.range {
  display: flex;
  align-items: center;
  gap: 0.3rem;
}
.number,
.number :deep(input) {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
}
.trigger {
  align-self: flex-start;
  cursor: pointer;
}
</style>

<style>
/* The list is placed outside this component's scope by its popper. */
.zmap-scene .options {
  z-index: 40;
  max-height: 16rem;
  overflow-y: auto;
  border: 1px solid var(--zv-rule);
  border-radius: 6px;
  background: var(--zv-panel-bg);
  color: var(--zv-text);
  box-shadow: 0 8px 28px rgb(0 0 0 / 30%);
}
</style>
