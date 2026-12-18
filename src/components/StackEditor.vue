<script setup lang="ts">
/**
 * An item's modifier stack, as cards: each step's parameters, on/off, order and what it made. Steps
 * apply top to bottom; the last one's result is shown in the item's place.
 */
import { computed, reactive, ref } from 'vue';
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from 'reka-ui';
import type { StackStep, StepParam } from '../model/document';
import { addStep, duplicateStep, moveStep, removeStep, setStepEnabled, setStepParam } from '../model/stacks';
import { paramsOf, type ParamSpec, type StackItemKind, type StepType } from '../modifiers/steps';
import type { ViewerContext } from '../plugins/types';
import { useThemeRoot } from './themeRoot';

const props = defineProps<{ ctx: ViewerContext; item: string; kind: StackItemKind }>();

const anchor = ref<HTMLElement | null>(null);
const themeRoot = useThemeRoot(anchor);

const steps = computed<StackStep[]>(() => props.ctx.doc.value.stacks[props.item] ?? []);
const status = computed(() => props.ctx.status.value?.stacks[props.item] ?? null);
const types = computed(() => new Map(props.ctx.stackSteps().map((t) => [t.id, t])));
const offered = computed(() => props.ctx.stackSteps().filter((t) => t.kinds.includes(props.kind)));

/** Cards folded shut, by item and step: how the person left them, not part of the document. */
const folded = reactive(new Set<string>());
const foldKey = (step: StackStep): string => `${props.item}/${step.id}`;
function toggleFold(step: StackStep): void {
  const k = foldKey(step);
  if (folded.has(k)) folded.delete(k);
  else folded.add(k);
}

/** The columns a step gets: what the step before it passed on, or the item's own. */
function inputColumns(k: number): string[] {
  const s = status.value;
  for (let j = k - 1; j >= 0; j--) {
    const before = s?.steps[steps.value[j].id];
    if (before) return before.columns;
  }
  if (s?.input) return s.input.columns;
  return props.ctx.engine()?.stackInput(props.item)?.table.columns.map((c) => c.name) ?? [];
}

function numericColumns(): Set<string> {
  const t = props.ctx.engine()?.stackInput(props.item)?.table;
  return new Set(t?.columns.filter((c) => c.type === 'number').map((c) => c.name) ?? []);
}

function apply(changes: ReturnType<typeof setStepParam>): void {
  if (changes.length) props.ctx.actions.apply(changes);
}

function add(type: StepType): void {
  // A column parameter starts on a column the item has, so the step does something at once.
  const columns = inputColumns(steps.value.length);
  const numeric = numericColumns();
  const params: Record<string, StepParam> = {};
  for (const p of type.params) {
    if (p.kind === 'column') {
      const fits = (c: string) => !p.numeric || numeric.has(c);
      const start = p.default && columns.includes(p.default) ? p.default : columns.find((c) => fits(c) && !['x', 'y'].includes(c)) ?? columns.find(fits);
      if (start) params[p.name] = start;
    } else if (p.kind === 'columns') params[p.name] = [...columns];
  }
  const { changes } = addStep(props.ctx.doc.value, props.item, type.id, params);
  apply(changes);
}

const set = (step: StackStep, name: string, value: StepParam): void => apply(setStepParam(props.ctx.doc.value, props.item, step.id, name, value));

function paramValue(step: StackStep, p: ParamSpec): StepParam {
  const type = types.value.get(step.type);
  return type ? paramsOf(type, step)[p.name] : '';
}

function toggleColumn(step: StackStep, p: ParamSpec, column: string, on: boolean): void {
  const now = paramValue(step, p);
  const list = Array.isArray(now) ? now : [];
  const next = on ? inputColumns(steps.value.indexOf(step)).filter((c) => c === column || list.includes(c)) : list.filter((c) => c !== column);
  set(step, p.name, next);
}

function onNumber(step: StackStep, p: ParamSpec, e: Event): void {
  const v = (e.target as HTMLInputElement).valueAsNumber;
  if (Number.isFinite(v)) set(step, p.name, v);
}

function onCode(step: StackStep, p: ParamSpec, e: Event): void {
  const v = (e.target as HTMLTextAreaElement).value;
  if (v !== paramValue(step, p)) set(step, p.name, v);
}

function codeKey(step: StackStep, p: ParamSpec, e: KeyboardEvent): void {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    onCode(step, p, e);
  }
}

const n = (k: number): string => k.toLocaleString();
/** A number with a small range gets a slider as well as its field. */
const ranged = (p: ParamSpec): boolean => p.kind === 'number' && p.min !== undefined && p.max !== undefined && p.max - p.min <= 1000;
const summaryOf = (step: StackStep): string => {
  const type = types.value.get(step.type);
  return type?.summary?.(paramsOf(type, step)) ?? '';
};
</script>

<template>
  <section ref="anchor" class="stack" aria-label="Modifiers">
    <header class="head">
      <h4>Modifiers</h4>
      <DropdownMenuRoot :modal="false">
        <DropdownMenuTrigger class="add" :disabled="!offered.length">+ Add modifier</DropdownMenuTrigger>
        <DropdownMenuPortal :to="themeRoot">
          <DropdownMenuContent class="zv-menu" align="end" :side-offset="4" :collision-padding="8">
            <DropdownMenuItem v-for="t in offered" :key="t.id" class="zv-menu-item column" @select="add(t)">
              <span>{{ t.title }}</span>
              <span class="zv-menu-help">{{ t.description }}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenuPortal>
      </DropdownMenuRoot>
    </header>

    <p v-if="!steps.length" class="hint">
      None yet. A modifier changes what this {{ kind === 'points' ? 'layer shows' : 'table holds' }}, without changing its data: filter it, thin it,
      add a column… They apply top to bottom.
    </p>
    <p v-else-if="status" class="status" :class="status.state" role="status">
      {{ status.message }}
    </p>

    <ol class="cards">
      <li
        v-for="(step, k) in steps"
        :key="step.id"
        class="card"
        :class="{ off: !step.enabled, error: status?.steps[step.id]?.state === 'error' }"
        :data-step="step.id"
      >
        <div class="card-head">
          <button
            type="button"
            class="fold"
            :aria-expanded="!folded.has(foldKey(step))"
            :aria-label="folded.has(foldKey(step)) ? 'Show its settings' : 'Hide its settings'"
            @click="toggleFold(step)"
          >
            {{ folded.has(foldKey(step)) ? '▸' : '▾' }}
          </button>
          <input
            type="checkbox"
            :checked="step.enabled"
            :aria-label="`Apply ${types.get(step.type)?.title ?? step.type}`"
            title="Apply this step"
            @change="apply(setStepEnabled(ctx.doc.value, item, step.id, ($event.target as HTMLInputElement).checked))"
          />
          <span class="title" :title="types.get(step.type)?.description">{{ types.get(step.type)?.title ?? step.type }}</span>
          <span class="summary" :title="summaryOf(step)">{{ summaryOf(step) }}</span>
          <span v-if="status?.steps[step.id]?.state === 'done'" class="rows" title="Rows after this step">{{ n(status.steps[step.id].rows) }}</span>
          <DropdownMenuRoot :modal="false">
            <DropdownMenuTrigger class="more" :aria-label="`More for ${types.get(step.type)?.title ?? step.type}`">⋯</DropdownMenuTrigger>
            <DropdownMenuPortal :to="themeRoot">
              <DropdownMenuContent class="zv-menu" align="end" :side-offset="4" :collision-padding="8">
                <DropdownMenuItem class="zv-menu-item" :disabled="k === 0" @select="apply(moveStep(ctx.doc.value, item, step.id, -1))">Move up</DropdownMenuItem>
                <DropdownMenuItem class="zv-menu-item" :disabled="k === steps.length - 1" @select="apply(moveStep(ctx.doc.value, item, step.id, 1))">
                  Move down
                </DropdownMenuItem>
                <DropdownMenuItem class="zv-menu-item" @select="apply(duplicateStep(ctx.doc.value, item, step.id))">Duplicate</DropdownMenuItem>
                <DropdownMenuSeparator class="zv-menu-separator" />
                <DropdownMenuItem class="zv-menu-item danger" @select="apply(removeStep(ctx.doc.value, item, step.id))">Remove</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenuPortal>
          </DropdownMenuRoot>
          <button type="button" class="remove" :aria-label="`Remove ${types.get(step.type)?.title ?? step.type}`" title="Remove" @click="apply(removeStep(ctx.doc.value, item, step.id))">
            ×
          </button>
        </div>

        <div v-if="!folded.has(foldKey(step)) && types.get(step.type)" class="params">
          <template v-for="p in types.get(step.type)!.params" :key="p.name">
            <label v-if="p.kind === 'column'" class="param">
              <span>{{ p.label }}</span>
              <select :value="paramValue(step, p)" @change="set(step, p.name, ($event.target as HTMLSelectElement).value)">
                <option value="" disabled>Pick a column</option>
                <option v-if="paramValue(step, p) && !inputColumns(k).includes(String(paramValue(step, p)))" :value="paramValue(step, p)">
                  {{ paramValue(step, p) }} (not there)
                </option>
                <option v-for="c in inputColumns(k)" :key="c" :value="c">{{ c }}</option>
              </select>
            </label>
            <fieldset v-else-if="p.kind === 'columns'" class="param columns">
              <legend>{{ p.label }}</legend>
              <label v-for="c in inputColumns(k)" :key="c" class="column-check">
                <input
                  type="checkbox"
                  :checked="(paramValue(step, p) as string[]).includes(c)"
                  @change="toggleColumn(step, p, c, ($event.target as HTMLInputElement).checked)"
                />
                {{ c }}
              </label>
            </fieldset>
            <label v-else-if="p.kind === 'number'" class="param">
              <span>{{ p.label }}</span>
              <input
                v-if="ranged(p)"
                type="range"
                :min="p.min"
                :max="p.max"
                :step="p.step ?? 'any'"
                :value="paramValue(step, p)"
                @input="onNumber(step, p, $event)"
              />
              <input type="number" class="number" :class="{ wide: !ranged(p) }" :min="p.min" :max="p.max" :step="p.step ?? 'any'" :value="paramValue(step, p)" @change="onNumber(step, p, $event)" />
            </label>
            <label v-else-if="p.kind === 'text'" class="param">
              <span>{{ p.label }}</span>
              <input type="text" :value="paramValue(step, p)" :placeholder="p.placeholder" @change="set(step, p.name, ($event.target as HTMLInputElement).value)" />
            </label>
            <label v-else-if="p.kind === 'choice'" class="param">
              <span>{{ p.label }}</span>
              <select :value="paramValue(step, p)" @change="set(step, p.name, ($event.target as HTMLSelectElement).value)">
                <option v-for="o in p.options" :key="o.value" :value="o.value">{{ o.label }}</option>
              </select>
            </label>
            <label v-else-if="p.kind === 'boolean'" class="param check">
              <input type="checkbox" :checked="paramValue(step, p) === true" @change="set(step, p.name, ($event.target as HTMLInputElement).checked)" />
              <span>{{ p.label }}</span>
            </label>
            <label v-else-if="p.kind === 'code'" class="param code">
              <span>{{ p.label }} <small>(input is {{ p.language === 'sql' ? 'the table input' : 'table; set result' }}; Ctrl+Enter or leave to run)</small></span>
              <textarea
                :value="String(paramValue(step, p))"
                spellcheck="false"
                rows="4"
                @change="onCode(step, p, $event)"
                @keydown="codeKey(step, p, $event)"
              ></textarea>
            </label>
          </template>
        </div>
        <p v-if="status?.steps[step.id]?.state === 'error'" class="step-error" role="alert">{{ status.steps[step.id].message }}</p>
        <p v-else-if="!types.get(step.type)" class="step-error">There is no step type {{ step.type }}: is its plugin turned on?</p>
      </li>
    </ol>
  </section>
</template>

<style scoped>
.stack {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

h4 {
  margin: 0;
  font-size: 0.75rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--zv-muted);
}

.add {
  font: inherit;
  font-size: 0.78rem;
  padding: 0.15rem 0.5rem;
  color: inherit;
  background: none;
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
  cursor: pointer;
}

.add:hover:not(:disabled) {
  background: var(--zv-hover);
}

.zv-menu-item.column {
  flex-direction: column;
  align-items: flex-start;
  gap: 0.05rem;
  max-width: 18rem;
}

.hint,
.status {
  margin: 0;
  font-size: 0.75rem;
  color: var(--zv-muted);
}

.status.error {
  color: var(--zv-error);
}

.cards {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.card {
  border: 1px solid var(--zv-rule);
  border-left: 3px solid var(--zv-accent);
  border-radius: 5px;
  background: var(--zv-chrome-bg);
  font-size: 0.8rem;
}

.card.off {
  border-left-color: var(--zv-rule);
}

.card.off .params,
.card.off .title {
  opacity: 0.55;
}

.card.error {
  border-left-color: var(--zv-error);
}

.card-head {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.2rem 0.3rem;
  min-width: 0;
}

.card-head input {
  margin: 0;
}

.fold,
.more,
.remove {
  flex: none;
  padding: 0 0.25rem;
  font: inherit;
  color: var(--zv-muted);
  background: none;
  border: none;
  border-radius: 3px;
  cursor: pointer;
}

.fold:hover,
.more:hover,
.remove:hover {
  background: var(--zv-hover);
  color: inherit;
}

.title {
  flex: none;
  font-weight: 600;
}

.summary {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--zv-muted);
}

.rows {
  flex: none;
  font-size: 0.72rem;
  font-variant-numeric: tabular-nums;
  color: var(--zv-muted);
}

.params {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  padding: 0.25rem 0.5rem 0.45rem 1.6rem;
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

.param textarea {
  width: 100%;
  box-sizing: border-box;
  font-family: var(--zv-mono, ui-monospace, monospace);
  font-size: 0.75rem;
  resize: vertical;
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

.step-error {
  margin: 0;
  padding: 0 0.5rem 0.35rem 1.6rem;
  font-size: 0.75rem;
  color: var(--zv-error);
}
</style>
