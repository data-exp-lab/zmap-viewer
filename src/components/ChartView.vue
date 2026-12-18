<script setup lang="ts">
/**
 * Draws a chart's output. Vega-Lite is drawn with Vega, which may read no URLs or files: a spec
 * carries its data. SVG is shown as an image, so nothing in it runs.
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { View } from 'vega';
import type { ChartOutput } from '../charts/types';

const props = defineProps<{ output: ChartOutput | null; dark: boolean }>();
const emit = defineEmits<{ error: [message: string] }>();

const host = ref<HTMLElement | null>(null);
let view: View | null = null;

type Vega = { vega: typeof import('vega'); vl: typeof import('vega-lite') };
let libs: Promise<Vega> | null = null;
const loadVega = (): Promise<Vega> => (libs ??= Promise.all([import('vega'), import('vega-lite')]).then(([vega, vl]) => ({ vega, vl })));

/** Axis and legend colours for the dark theme; the light theme takes Vega's own. */
const DARK = {
  background: null,
  axis: { labelColor: '#c9ced6', titleColor: '#c9ced6', gridColor: '#3a3f47', domainColor: '#6b7280', tickColor: '#6b7280' },
  legend: { labelColor: '#c9ced6', titleColor: '#c9ced6' },
  title: { color: '#e5e7eb' },
  header: { labelColor: '#c9ced6', titleColor: '#c9ced6' },
  view: { stroke: '#3a3f47' },
};

const svgUrl = computed(() => (props.output?.kind === 'svg' ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(props.output.svg)}` : ''));

async function draw(): Promise<void> {
  view?.finalize();
  view = null;
  const out = props.output;
  if (!host.value || out?.kind !== 'vega-lite') return;
  try {
    const { vega, vl } = await loadVega();
    if (props.output !== out || !host.value) return;
    const spec = props.dark ? { ...out.spec, config: { ...DARK, ...((out.spec.config as object | undefined) ?? {}) } } : out.spec;
    const loader = vega.loader();
    const refuse = (): Promise<never> => Promise.reject(new Error('charts read no URLs or files: put the data in the chart'));
    loader.load = refuse;
    loader.sanitize = refuse;
    host.value.replaceChildren();
    view = new vega.View(vega.parse(vl.compile(spec as never).spec), { renderer: 'svg', container: host.value, hover: true, loader });
    await view.runAsync();
  } catch (err) {
    emit('error', err instanceof Error ? err.message : String(err));
  }
}

watch(
  [() => props.output, () => props.dark, host],
  () => void draw(),
  { immediate: true },
);

onBeforeUnmount(() => {
  view?.finalize();
  view = null;
});
</script>

<template>
  <div class="chart-view">
    <div v-if="output?.kind === 'vega-lite'" ref="host" class="vega" role="img" aria-label="Chart"></div>
    <img v-else-if="output?.kind === 'svg'" class="svg" :src="svgUrl" alt="Chart" />
    <p v-else-if="output?.kind === 'message'" class="message">{{ output.message }}</p>
  </div>
</template>

<style scoped>
.chart-view {
  min-width: 0;
}

.vega {
  width: 100%;
}

.svg {
  display: block;
  max-width: 100%;
  height: auto;
  background: #fff;
  border-radius: 4px;
}

.message {
  margin: 0;
  color: var(--zv-muted);
  font-size: 0.8rem;
}
</style>
