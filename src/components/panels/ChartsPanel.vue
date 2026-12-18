<script setup lang="ts">
/**
 * The Charts panel: the document's charts listed on the left, the one picked drawn on the right
 * with its settings. A chart is made again when its settings change, or with Run.
 */
import { computed, ref, shallowReactive, watch } from 'vue';
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui';
import type { ChartDef, StepParam } from '../../model/document';
import { deleteChart, newChart, renameChart, setChartParam } from '../../model/charts';
import { paramsOf } from '../../modifiers/steps';
import { pinnedId, type ChartEnv, type ChartOutput, type ChartType } from '../../charts/types';
import type { ViewerContext } from '../../plugins/types';
import ChartView from '../ChartView.vue';
import ParamFields from '../ParamFields.vue';
import { useThemeRoot } from '../themeRoot';
import { pickedChart, settingsOpen } from '../chartSelection';

const props = defineProps<{ ctx: ViewerContext }>();

const anchor = ref<HTMLElement | null>(null);
const themeRoot = useThemeRoot(anchor);

const types = computed(() => new Map(props.ctx.chartTypes().map((t) => [t.id, t])));
/** Pinned charts first (the strip logs, while there are holes), then the document's. */
const charts = computed<[string, ChartDef][]>(() => [
  ...props.ctx
    .chartTypes()
    .filter((t) => t.pinned?.when(props.ctx))
    .map((t): [string, ChartDef] => [pinnedId(t.id), { label: t.pinned!.label, type: t.id, params: {} }]),
  ...Object.entries(props.ctx.doc.value.charts),
]);
const offered = computed(() => props.ctx.chartTypes().filter((t) => !t.pinned));
const isPinned = (id: string): boolean => id.startsWith('@');
const current = computed<[string, ChartDef] | null>(() => charts.value.find(([id]) => id === pickedChart.value) ?? charts.value[0] ?? null);
const currentType = computed<ChartType | null>(() => (current.value ? (types.value.get(current.value[1].type) ?? null) : null));
const dark = computed(() => props.ctx.theme.value === 'dark');

interface Drawn {
  key: string;
  state: 'running' | 'done' | 'error';
  output: ChartOutput | null;
  printed: string[];
  error: string;
}
/**
 * What each chart last drew, by id: kept while the panel is closed, not part of the document.
 * Shallow, so a spec reaches Vega as it is (Vega copies it, which it cannot do through a proxy);
 * entries are replaced, never changed.
 */
const drawn = shallowReactive(new Map<string, Drawn>());

const env: ChartEnv = {
  async python(code) {
    // Only the Python plugin's chart types run Python, and they are offered only while it is on.
    const { runChartPython } = await import('../../python/runtime');
    return runChartPython(() => props.ctx.engine(), code);
  },
};

let runs = 0;
async function draw(id: string, chart: ChartDef, type: ChartType, force = false): Promise<void> {
  if (!type.render) return;
  const params = paramsOf(type, chart);
  const key = JSON.stringify([chart.type, params]);
  const had = drawn.get(id);
  if (!force && had?.key === key) return;
  const run = ++runs;
  drawn.set(id, { key, state: 'running', output: had?.output ?? null, printed: [], error: '' });
  try {
    const { output, printed = [] } = await type.render(params, env);
    if (drawn.get(id)?.key !== key || run < runs) return;
    drawn.set(id, { key, state: 'done', output, printed, error: '' });
  } catch (err) {
    if (drawn.get(id)?.key !== key) return;
    drawn.set(id, { key, state: 'error', output: null, printed: [], error: err instanceof Error ? err.message : String(err) });
  }
}

watch(
  [current, currentType],
  () => {
    if (current.value && currentType.value) void draw(current.value[0], current.value[1], currentType.value);
  },
  { immediate: true },
);

const now = computed(() => (current.value ? drawn.get(current.value[0]) : undefined));

function add(type: ChartType): void {
  const params: Record<string, StepParam> = type.start?.(props.ctx) ?? {};
  const n = Object.values(props.ctx.doc.value.charts).filter((c) => c.type === type.id).length + 1;
  const { changes, id } = newChart(props.ctx.doc.value, { label: `${type.title} ${n}`, type: type.id, params });
  props.ctx.actions.apply(changes);
  pickedChart.value = id;
  settingsOpen.value = true;
}

function set(name: string, value: StepParam): void {
  if (current.value) props.ctx.actions.apply(setChartParam(props.ctx.doc.value, current.value[0], name, value));
}

async function rename(id: string): Promise<void> {
  const c = props.ctx.doc.value.charts[id];
  if (!c) return;
  const label = await props.ctx.commands.prompt({ title: 'Rename the chart', value: c.label, ok: 'Rename', validate: (v) => (v.trim() ? '' : 'A chart needs a name.') });
  if (label !== null) props.ctx.actions.apply(renameChart(props.ctx.doc.value, id, label));
}

function remove(id: string): void {
  props.ctx.actions.apply(deleteChart(props.ctx.doc.value, id));
  drawn.delete(id);
  if (pickedChart.value === id) pickedChart.value = null;
}

/** Drawing what the chart made failed (a spec Vega cannot draw). */
function failed(message: string): void {
  const id = current.value?.[0];
  const had = id ? drawn.get(id) : undefined;
  if (id && had) drawn.set(id, { ...had, state: 'error', error: message });
}

function rerun(): void {
  if (current.value && currentType.value) void draw(current.value[0], current.value[1], currentType.value, true);
}
</script>

<template>
  <div ref="anchor" class="charts-panel">
    <aside class="list" aria-label="Charts">
      <div class="list-head">
        <span>Charts</span>
        <DropdownMenuRoot :modal="false">
          <DropdownMenuTrigger class="new" :disabled="!offered.length" title="New chart">+ New</DropdownMenuTrigger>
          <DropdownMenuPortal :to="themeRoot">
            <DropdownMenuContent class="zv-menu" align="start" :side-offset="4" :collision-padding="8">
              <DropdownMenuItem v-for="t in offered" :key="t.id" class="zv-menu-item chart-type" @select="add(t)">
                <span>{{ t.title }}</span>
                <span class="zv-menu-help">{{ t.description }}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenuPortal>
        </DropdownMenuRoot>
      </div>
      <ul>
        <li v-for="[id, c] in charts" :key="id" :class="{ selected: current?.[0] === id }" :data-chart="id">
          <button
            type="button"
            class="name"
            :title="isPinned(id) ? c.label : `${c.label}: click to show, double-click to rename`"
            @click="pickedChart = id"
            @dblclick="!isPinned(id) && rename(id)"
          >
            <span class="label">{{ c.label }}</span>
            <span v-if="(types.get(c.type)?.title ?? c.type) !== c.label" class="type">{{ types.get(c.type)?.title ?? c.type }}</span>
          </button>
          <button v-if="!isPinned(id)" type="button" class="remove" :aria-label="`Delete ${c.label}`" title="Delete the chart" @click="remove(id)">×</button>
        </li>
      </ul>
      <p v-if="!charts.length" class="hint">
        No charts yet. <template v-if="offered.length">+ New makes one.</template>
        <template v-else>Chart types come with plugins: turn on Python in the settings for Altair and matplotlib.</template>
      </p>
      <button type="button" class="example" title="Add example charts and a modifier stack, made from what is loaded" @click="ctx.commands.run('load-example')">
        Load example
      </button>
    </aside>

    <section v-if="current" class="main">
      <header class="main-head">
        <h3>{{ current[1].label }}</h3>
        <span class="state" :class="now?.state" role="status">
          {{ now?.state === 'running' ? 'Drawing… (Python loads the first time)' : '' }}
        </span>
        <button v-if="currentType?.params.length" type="button" :aria-expanded="settingsOpen" @click="settingsOpen = !settingsOpen">
          {{ settingsOpen ? 'Hide settings' : 'Settings' }}
        </button>
        <button v-if="currentType?.render" type="button" :disabled="!currentType || now?.state === 'running'" title="Draw it again, with the data as it is now" @click="rerun">Run</button>
      </header>
      <component :is="currentType.component" v-if="currentType?.component" class="own" :ctx="ctx" />
      <div v-else class="body" :class="{ split: settingsOpen && currentType?.params.length }">
        <ParamFields
          v-if="settingsOpen && currentType?.params.length"
          class="settings"
          :specs="currentType.params"
          :values="paramsOf(currentType, current[1])"
          :columns="[]"
          :dark="dark"
          @set="set"
        />
        <div class="out">
          <p v-if="!currentType" class="error">There is no chart type {{ current[1].type }}: is its plugin turned on?</p>
          <p v-else-if="now?.state === 'error'" class="error" role="alert">{{ now.error }}</p>
          <ChartView v-else :output="now?.output ?? null" :dark="dark" @error="failed" />
          <details v-if="now?.printed.length" class="printed">
            <summary>It printed</summary>
            <pre>{{ now.printed.join('\n') }}</pre>
          </details>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.charts-panel {
  display: grid;
  grid-template-columns: 13rem minmax(0, 1fr);
  gap: 0.75rem;
  height: 100%;
  min-height: 0;
  box-sizing: border-box;
  padding: 0.35rem 0.5rem;
  font-size: 0.8rem;
}

.list {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  min-height: 0;
  overflow-y: auto;
  border-right: 1px solid var(--zv-rule);
  padding-right: 0.5rem;
}

.list-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.72rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--zv-muted);
}

.new {
  font: inherit;
  text-transform: none;
  letter-spacing: 0;
  font-size: 0.78rem;
  padding: 0.1rem 0.45rem;
  color: var(--zv-text);
  background: none;
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
  cursor: pointer;
}

.zv-menu-item.chart-type {
  flex-direction: column;
  align-items: flex-start;
  gap: 0.05rem;
  max-width: 20rem;
}

ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

li {
  display: flex;
  align-items: center;
  border-radius: 3px;
}

li.selected {
  background: var(--zv-active);
}

li:hover:not(.selected) {
  background: var(--zv-hover);
}

.name {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  padding: 0.2rem 0.35rem;
  font: inherit;
  color: inherit;
  text-align: left;
  background: none;
  border: none;
  cursor: pointer;
}

.label {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.type {
  font-size: 0.7rem;
  color: var(--zv-muted);
}

.remove {
  padding: 0 0.35rem;
  color: var(--zv-muted);
  background: none;
  border: none;
  cursor: pointer;
}

.hint {
  margin: 0;
  color: var(--zv-muted);
}

.example {
  align-self: flex-start;
  margin-top: auto;
  font: inherit;
  padding: 0.15rem 0.5rem;
  color: inherit;
  background: none;
  border: 1px dashed var(--zv-rule);
  border-radius: 4px;
  cursor: pointer;
}

.main {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  min-width: 0;
  min-height: 0;
}

.main-head {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.main-head h3 {
  margin: 0;
  font-size: 0.9rem;
}

.state {
  flex: 1;
  color: var(--zv-muted);
}

.own {
  min-height: 0;
  overflow: auto;
}

.body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.75rem;
  min-height: 0;
  overflow: auto;
}

.body.split {
  grid-template-columns: minmax(16rem, 0.8fr) minmax(0, 1.2fr);
}

.error {
  margin: 0;
  color: var(--zv-error);
  white-space: pre-wrap;
  font-family: var(--zv-mono, ui-monospace, monospace);
  font-size: 0.75rem;
}

.printed pre {
  max-height: 8rem;
  overflow: auto;
  margin: 0.25rem 0 0;
  font-size: 0.72rem;
}
</style>
