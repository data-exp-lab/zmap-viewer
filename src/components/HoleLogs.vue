<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import type { View } from 'vega';
import type { Hole, HoleSet } from '@data-exp-lab/formats';
import { DARK_CHART_COLORS, holesInBrush, LOG_PICK, logsSpec, MAX_LOGS, OVERVIEW_BRUSH, overviewRows, overviewSpec, type ChartColors } from '../analysis/logCharts';
import { layoutLogs, type LogHole } from '../analysis/logs';
import type { Change, HoleSettings, LogSettings, ViewerDocument } from '../model/document';
import type { EngineStatus } from '../scene/engine';

/**
 * The selected holes' logs side by side, and an overview map of every hole in their sets that
 * picks holes by brushing. Both charts read and write the document's selection, so the scene,
 * the layer list and the properties panel follow them. Vega loads when this view first opens.
 */
const props = defineProps<{
  doc: ViewerDocument;
  status: EngineStatus;
  holes: (ids?: readonly string[]) => LogHole[];
  demGround: (set: HoleSet) => Promise<Map<Hole, number>>;
  /** The theme shown; the charts take its colours and redraw when it changes. */
  theme?: string;
}>();
const emit = defineEmits<{ apply: [changes: Change[]]; frame: [ids: string[]]; close: [] }>();

const overviewEl = ref<HTMLDivElement | null>(null);
const logsEl = ref<HTMLDivElement | null>(null);
const loadError = ref('');
const ground = shallowRef<Map<Hole, number> | undefined>(undefined);
const groundError = ref('');

type Vega = { vega: typeof import('vega'); vl: typeof import('vega-lite') };
let libs: Promise<Vega> | null = null;
const loadVega = (): Promise<Vega> => (libs ??= Promise.all([import('vega'), import('vega-lite')]).then(([vega, vl]) => ({ vega, vl })));

const logs = computed(() => props.doc.logs);
const selected = computed(() => props.holes(props.doc.selectedLayers));
/** Every hole of the sets the selected holes belong to: what the overview shows. */
const sets = computed(() => [...new Set(selected.value.map((h) => h.set))]);
const pool = computed(() => {
  const inSets = new Set(sets.value);
  return props.holes().filter((h) => inSets.has(h.set));
});
const status = computed(() => {
  const first = selected.value[0];
  return first ? (props.status.layers.find((l) => l.id === first.id)?.hole ?? null) : null;
});
const properties = computed(() => status.value?.properties ?? []);
const fill = computed(() => logs.value.fill ?? properties.value.find((p) => p.shape === 'intervals')?.name ?? null);
const curve = computed(() => logs.value.curve ?? properties.value.find((p) => p.type === 'number' && p.shape === 'samples')?.name ?? null);
const colormap = computed(() => {
  const s = props.doc.layers[selected.value[0]?.id ?? ''] as HoleSettings | undefined;
  return s?.colormap ?? 'Viridis (matplotlib)';
});

/** Category tops to sort by or flatten on: each category of each interval property. */
const tops = computed(() =>
  properties.value
    .filter((p) => p.type === 'category')
    .flatMap((p) => (status.value?.summaries[p.name]?.categories ?? []).map((c) => ({ key: `${p.name}=${c}`, label: `Top of ${c} (${p.name})` }))),
);
const sortOptions = computed(() => [
  { key: '', label: 'Order picked' },
  { key: 'name', label: 'Name' },
  { key: 'elevation', label: 'Collar elevation' },
  { key: 'depth', label: 'Total depth' },
  { key: 'lon', label: 'West to east' },
  { key: 'lat', label: 'South to north' },
  ...(status.value?.meta ?? []).map((m) => ({ key: `meta:${m.name}`, label: m.name })),
  ...tops.value.map((t) => ({ key: `top:${t.key}`, label: t.label })),
]);
const sortTitle = computed(() => sortOptions.value.find((o) => o.key === (logs.value.sortBy ?? ''))?.label ?? null);

const layout = computed(() => layoutLogs(selected.value, logs.value, ground.value));

// The DEM's collars, fetched once per set when the elevation datum asks for them.
watch(
  () => [logs.value.datum, logs.value.collar, sets.value] as const,
  async ([datum, collar, list]) => {
    groundError.value = '';
    if (datum !== 'elevation' || collar !== 'dem' || list.length === 0) return;
    try {
      const maps = await Promise.all(list.map((s) => props.demGround(s)));
      ground.value = new Map(maps.flatMap((m) => [...m]));
    } catch (err) {
      groundError.value = `DEM collars unavailable: ${err instanceof Error ? err.message : String(err)}`;
    }
  },
  { immediate: true },
);

function set(key: keyof LogSettings, value: unknown): void {
  emit('apply', [{ path: ['logs', key], value }]);
}
const value = (e: Event) => (e.target as HTMLSelectElement).value;

let overviewView: View | null = null;
let logsView: View | null = null;
let brushTimer: ReturnType<typeof setTimeout> | undefined;

/** The theme's colours, read from the CSS variables where the charts are drawn. */
function themeColors(el: HTMLElement): ChartColors {
  const css = getComputedStyle(el);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return { text: v('--zv-text', DARK_CHART_COLORS.text), muted: v('--zv-muted', DARK_CHART_COLORS.muted), rule: v('--zv-rule', DARK_CHART_COLORS.rule) };
}

async function drawOverview(): Promise<void> {
  const el = overviewEl.value;
  if (!el) return;
  try {
    const { vega, vl } = await loadVega();
    const rows = overviewRows(pool.value, new Set(props.doc.selectedLayers), logs.value.sortBy);
    const numericKey = rows.some((r) => r.key !== null) ? sortTitle.value : null;
    const spec = overviewSpec(rows, numericKey, colormap.value, { width: Math.max(120, el.clientWidth - 110), height: Math.max(80, el.clientHeight - 50) }, themeColors(el));
    overviewView?.finalize();
    const view = new vega.View(vega.parse(vl.compile(spec as never).spec), { renderer: 'canvas', container: el, hover: true });
    overviewView = view;
    view.addSignalListener(OVERVIEW_BRUSH, (_name: string, brush: Record<string, unknown>) => {
      clearTimeout(brushTimer);
      // Picked when the brush settles, not on every move.
      brushTimer = setTimeout(() => {
        const ids = holesInBrush(rows, brush);
        if (ids.length) emit('apply', [{ path: ['selectedLayers'], value: ids }]);
      }, 250);
    });
    await view.runAsync();
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : String(err);
  }
}

async function drawLogs(): Promise<void> {
  const el = logsEl.value;
  if (!el) return;
  try {
    const { vega, vl } = await loadVega();
    const count = Math.min(MAX_LOGS, layout.value.columns.length);
    const columnWidth = Math.max(24, Math.min(90, Math.floor((el.clientWidth - 90) / Math.max(1, count)) - 6));
    const spec = logsSpec({
      layout: layout.value,
      fill: fill.value,
      curve: curve.value,
      status: status.value,
      colormap: colormap.value,
      height: Math.max(100, el.clientHeight - 110),
      columnWidth,
      colors: themeColors(el),
    });
    logsView?.finalize();
    logsView = new vega.View(vega.parse(vl.compile(spec as never).spec), { renderer: 'canvas', container: el, hover: true });
    // Clicking a log takes the camera to its hole, leaving the selection as it is.
    if (fill.value !== null) {
      logsView.addSignalListener(LOG_PICK, (_name: string, picked: { hole?: string[] }) => {
        const id = picked?.hole?.[0];
        if (id) emit('frame', [id]);
      });
    }
    await logsView.runAsync();
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : String(err);
  }
}

// Only the overview's data changes on brushing: redrawing it would drop the brush mid-drag.
watch(
  () => [pool.value, logs.value.sortBy, colormap.value] as const,
  () => void drawOverview(),
);
watch(
  () => props.doc.selectedLayers,
  (ids) => {
    if (!overviewView) return void drawOverview();
    const picked = new Set(ids);
    const rows = overviewRows(pool.value, picked, logs.value.sortBy);
    void overviewView.data('holes', rows).runAsync();
  },
);
watch([layout, fill, curve, status, colormap], () => void drawLogs());
// The theme's variables change after the class does, so the redraw waits for the next frame.
watch(
  () => props.theme,
  () =>
    requestAnimationFrame(() => {
      void drawOverview();
      void drawLogs();
    }),
);
watch([overviewEl, logsEl], () => {
  void drawOverview();
  void drawLogs();
});

onBeforeUnmount(() => {
  clearTimeout(brushTimer);
  overviewView?.finalize();
  logsView?.finalize();
});
</script>

<template>
  <section class="hole-logs" aria-label="Hole logs">
    <header>
      <span class="count">{{ layout.columns.length }} of {{ selected.length }} holes</span>
      <div class="controls">
        <label>
          Sort
          <select :value="logs.sortBy ?? ''" @change="set('sortBy', value($event) || null)">
            <option v-for="o in sortOptions" :key="o.key" :value="o.key">{{ o.label }}</option>
          </select>
        </label>
        <label class="check"><input type="checkbox" :checked="logs.descending" @change="set('descending', ($event.target as HTMLInputElement).checked)" /> Reverse</label>
        <label>
          Datum
          <select :value="logs.datum" @change="set('datum', value($event))">
            <option value="depth">Depth below collar</option>
            <option value="elevation">Elevation</option>
            <option value="flatten">Flatten on a top</option>
          </select>
        </label>
        <label v-if="logs.datum === 'elevation'">
          Collar from
          <select :value="logs.collar" @change="set('collar', value($event))">
            <option value="file">the tables</option>
            <option value="dem">the DEM</option>
          </select>
        </label>
        <label v-if="logs.datum === 'flatten'">
          On
          <select :value="logs.flattenOn ?? ''" @change="set('flattenOn', value($event) || null)">
            <option value="" disabled>(pick a top)</option>
            <option v-for="t in tops" :key="t.key" :value="t.key">{{ t.label }}</option>
          </select>
        </label>
        <label>
          Fill
          <select :value="logs.fill ?? ''" @change="set('fill', value($event) || null)">
            <option value="">{{ fill ? `First (${fill})` : 'None' }}</option>
            <option v-for="p in properties" :key="p.name" :value="p.name">{{ p.name }}</option>
          </select>
        </label>
        <label>
          Curve
          <select :value="logs.curve ?? ''" @change="set('curve', value($event) || null)">
            <option value="">{{ curve ? `First (${curve})` : 'None' }}</option>
            <option v-for="p in properties.filter((q) => q.type === 'number')" :key="p.name" :value="p.name">{{ p.name }}</option>
          </select>
        </label>
      </div>
    </header>
    <p v-if="loadError" class="note error">Charts unavailable: {{ loadError }}</p>
    <p v-if="groundError" class="note error">{{ groundError }}</p>
    <p v-if="layout.omitted.length" class="note">
      Left out: {{ layout.omitted.map((o) => `${o.id.split(':').pop()} (${o.reason})`).join(', ') }}
    </p>
    <p v-if="layout.columns.length > MAX_LOGS" class="note">Showing the first {{ MAX_LOGS }} logs.</p>
    <div class="charts">
      <div ref="overviewEl" class="overview" title="Drag to pick holes; double-click to clear the brush"></div>
      <div ref="logsEl" class="logs" title="Click a log to fly to its hole"></div>
    </div>
  </section>
</template>

<style scoped>
.hole-logs {
  height: 100%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  padding: 0.4rem 0.8rem 0.5rem;
  font-size: 0.8rem;
}

header {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: baseline;
  gap: 0.4rem;
}

h2 {
  margin: 0;
  font-size: 0.95rem;
}

.count {
  font-weight: normal;
  opacity: 0.7;
  font-size: 0.8rem;
}

.controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.3rem 0.7rem;
}

.controls label {
  display: flex;
  align-items: center;
  gap: 0.25rem;
}

button.link {
  background: none;
  border: none;
  color: var(--zv-link);
  cursor: pointer;
  padding: 0;
  font: inherit;
}

.note {
  margin: 0;
  opacity: 0.8;
}

.note.error {
  color: var(--zv-error);
}

.charts {
  flex: 1;
  min-height: 0;
  display: flex;
  gap: 0.6rem;
}

.overview {
  flex: 0 0 18rem;
  min-width: 0;
}

.logs {
  flex: 1;
  min-width: 0;
  overflow: auto;
}
</style>
