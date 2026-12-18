<script setup lang="ts">
/** Fields for typed parameters (a stack step's, a chart's): each kind of parameter its own kind of field. */
import type { StepParam } from '../model/document';
import type { ParamSpec } from '../modifiers/steps';
import CodeField from './CodeField.vue';

const props = defineProps<{
  specs: readonly ParamSpec[];
  /** Every parameter's value, defaults filled in. */
  values: Readonly<Record<string, StepParam>>;
  /** What a column parameter can pick from. */
  columns: readonly string[];
  dark: boolean;
}>();
const emit = defineEmits<{ set: [name: string, value: StepParam] }>();

/** A number with a small range gets a slider as well as its field. */
const ranged = (p: ParamSpec): boolean => p.kind === 'number' && p.min !== undefined && p.max !== undefined && p.max - p.min <= 1000;
const list = (p: ParamSpec): string[] => {
  const v = props.values[p.name];
  return Array.isArray(v) ? v : [];
};

function toggleColumn(p: ParamSpec, column: string, on: boolean): void {
  const now = list(p);
  emit('set', p.name, on ? props.columns.filter((c) => c === column || now.includes(c)) : now.filter((c) => c !== column));
}

function onNumber(p: ParamSpec, e: Event): void {
  const v = (e.target as HTMLInputElement).valueAsNumber;
  if (Number.isFinite(v)) emit('set', p.name, v);
}

const value = (e: Event): string => (e.target as HTMLInputElement | HTMLSelectElement).value;
</script>

<template>
  <div class="fields">
    <template v-for="p in specs" :key="p.name">
      <label v-if="p.kind === 'column'" class="param" :title="p.help">
        <span>{{ p.label }}</span>
        <select :value="values[p.name]" @change="emit('set', p.name, value($event))">
          <option value="" disabled>Pick a column</option>
          <option v-if="values[p.name] && !columns.includes(String(values[p.name]))" :value="values[p.name]">{{ values[p.name] }} (not there)</option>
          <option v-for="c in columns" :key="c" :value="c">{{ c }}</option>
        </select>
      </label>
      <fieldset v-else-if="p.kind === 'columns'" class="param columns" :title="p.help">
        <legend>{{ p.label }}</legend>
        <label v-for="c in columns" :key="c" class="column-check">
          <input type="checkbox" :checked="list(p).includes(c)" @change="toggleColumn(p, c, ($event.target as HTMLInputElement).checked)" />
          {{ c }}
        </label>
      </fieldset>
      <label v-else-if="p.kind === 'number'" class="param" :title="p.help">
        <span>{{ p.label }}</span>
        <input v-if="ranged(p)" type="range" :min="p.min" :max="p.max" :step="p.step ?? 'any'" :value="values[p.name]" @input="onNumber(p, $event)" />
        <input
          type="number"
          class="number"
          :class="{ wide: !ranged(p) }"
          :min="p.min"
          :max="p.max"
          :step="p.step ?? 'any'"
          :value="values[p.name]"
          @change="onNumber(p, $event)"
        />
      </label>
      <label v-else-if="p.kind === 'text'" class="param" :title="p.help">
        <span>{{ p.label }}</span>
        <input type="text" :value="values[p.name]" :placeholder="p.placeholder" @change="emit('set', p.name, value($event))" />
      </label>
      <label v-else-if="p.kind === 'choice'" class="param" :title="p.help">
        <span>{{ p.label }}</span>
        <select :value="values[p.name]" @change="emit('set', p.name, value($event))">
          <option v-for="o in p.options" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
      </label>
      <label v-else-if="p.kind === 'boolean'" class="param check" :title="p.help">
        <input type="checkbox" :checked="values[p.name] === true" @change="emit('set', p.name, ($event.target as HTMLInputElement).checked)" />
        <span>{{ p.label }}</span>
      </label>
      <div v-else-if="p.kind === 'code'" class="param code">
        <span>{{ p.label }} <small>{{ p.help ?? '' }} Ctrl+Enter or click away to run.</small></span>
        <CodeField :value="String(values[p.name] ?? '')" :language="p.language" :dark="dark" :label="p.label" @commit="(v) => emit('set', p.name, v)" />
      </div>
    </template>
  </div>
</template>

<style scoped>
.fields {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.param {
  display: grid;
  grid-template-columns: 5.5rem minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.35rem;
}

.param > span {
  color: var(--zv-muted);
}

.param select,
.param input[type='text'] {
  grid-column: 2 / 4;
  min-width: 0;
}

.param input[type='range'] {
  min-width: 0;
}

.param .number {
  width: 4.5rem;
}

.param .number.wide {
  grid-column: 2 / 4;
  width: auto;
}

.param.check {
  display: flex;
}

.param.code {
  grid-template-columns: 1fr;
}

.param.code small {
  font-size: 0.7rem;
}

.columns {
  display: flex;
  flex-wrap: wrap;
  gap: 0.15rem 0.6rem;
  margin: 0;
  padding: 0.2rem 0.4rem;
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
  max-height: 8rem;
  overflow-y: auto;
}

.columns legend {
  padding: 0 0.2rem;
  color: var(--zv-muted);
}

.column-check {
  display: flex;
  align-items: center;
  gap: 0.2rem;
}
</style>
