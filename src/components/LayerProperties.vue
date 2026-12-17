<script setup lang="ts">
import { computed } from 'vue';
import type { LayerOrigin } from '../data/layerData';
import { LINE_WIDTH_RANGE, POINT_SIZE_RANGE, type LayerSettings, type ViewerDocument } from '../model/document';
import { MIXED, setOnLayers, sharedFields } from '../model/layerSelection';
import { coerceSetting } from '../remote/controller';
import type { RemoteSource } from '../remote/types';
import { FLAT_TARGET_ID } from '../scene/boundaries/drape';
import { buildElevationLut, COLORMAPS, cssGradient, type ColormapName } from '../scene/colorMap';
import type { EngineStatus, LayerStatus } from '../scene/engine';
import RemoteControls, { type RemoteRow } from './RemoteControls.vue';
import type { PanelActions } from './ViewerPanel.vue';

/** The settings of the selected layers: all of one, or those several share. */
const props = defineProps<{
  doc: ViewerDocument;
  status: EngineStatus;
  sources: RemoteSource<object>[];
  actions: PanelActions;
}>();

const ORIGINS: Record<LayerOrigin, string> = { dataset: 'dataset', put: 'added', bundled: 'reference', remote: 'remote' };

const selected = computed(() =>
  props.doc.selectedLayers.flatMap((id) => {
    const layer = props.status.layers.find((l) => l.id === id);
    const settings = props.doc.layers[id];
    return layer && settings ? [{ layer, settings }] : [];
  }),
);
const ids = computed(() => selected.value.map((s) => s.layer.id));
const single = computed<{ layer: LayerStatus; settings: LayerSettings } | null>(() => (selected.value.length === 1 ? selected.value[0] : null));
/** Colour images (3 or 4 bands) have no colormap: their bands are their colours. */
const colourImage = computed(() => selected.value.some((s) => (s.layer.image?.bands ?? 0) > 2));
const fields = computed(() =>
  sharedFields(selected.value.map((s) => s.settings)).filter((f) => !(colourImage.value && (f.key === 'colormap' || f.key === 'range'))),
);

const title = computed(() => single.value?.layer.label ?? `${selected.value.length} layers`);
const subtitle = computed(() => {
  if (single.value) return `${single.value.layer.kind} · ${ORIGINS[single.value.layer.origin]}`;
  const kinds = [...new Set(selected.value.map((s) => s.layer.kind))];
  return kinds.length === 1 ? `${kinds[0]} layers` : 'mixed kinds: their shared settings';
});

const LABELS: Record<string, string> = {
  visible: 'Shown',
  opacity: 'Opacity',
  pointSize: 'Point size',
  colormap: 'Colormap',
  color: 'Color',
  width: 'Width',
  drapeTarget: 'Drape on',
};

function setAll(key: string, value: unknown): void {
  props.actions.apply(setOnLayers(ids.value, key, value));
}

const mixed = (v: unknown): v is typeof MIXED => v === MIXED;
const el = (e: Event) => e.target as HTMLInputElement;
/** Surfaces a layer can be draped on; not draped, it lies flat at the top of the data. */
const surfaceTargets = computed(() => props.status.drapeTargets.filter((t) => t.id !== FLAT_TARGET_ID));
const draped = (v: unknown): boolean => typeof v === 'string' && v !== FLAT_TARGET_ID;
const drapeField = computed(() => fields.value.find((f) => f.key === 'drapeTarget'));
/** Blank is the top of the data; negative is below datum, as in the grids. */
function setElevation(text: string): void {
  const v = text.trim() === '' ? null : Number(text);
  if (v === null || Number.isFinite(v)) setAll('elevation', v);
}
function setDraped(on: boolean): void {
  setAll('drapeTarget', on ? (surfaceTargets.value[0]?.id ?? null) : null);
}

/** Values compactly: 4 significant digits, no trailing zeros. */
const formatValue = (v: number): string => String(Number(v.toPrecision(4)));

/** One image's own value range, shown where its range is left to the image. */
const ownRange = computed(() => (single.value?.layer.image?.valueRange ?? null));

/** Sets the range's low (0) or high (1) end; the other end, if unset, starts from the image's own. */
function setRangeEnd(end: 0 | 1, text: string, current: unknown): void {
  const set = Array.isArray(current) ? (current as [number, number]) : null;
  if (text.trim() === '') {
    // Clearing either end hands the range back to the image.
    setAll('range', null);
    return;
  }
  const v = Number(text);
  const base = set ?? ownRange.value ?? [0, 255];
  if (!Number.isFinite(v)) return;
  const range: [number, number] = end === 0 ? [v, base[1]] : [base[0], v];
  if (range[0] < range[1]) setAll('range', range);
}

/** The legend of a single image drawn by value. */
const legend = computed(() => {
  const s = single.value;
  if (!s || s.settings.kind !== 'image' || !s.layer.image || s.layer.image.bands > 2) return null;
  const [lo, hi] = s.settings.range ?? s.layer.image.valueRange ?? [0, 255];
  const lut = buildElevationLut(lo, hi, s.settings.colormap as ColormapName);
  return { lo: formatValue(lo), hi: formatValue(hi), gradient: cssGradient(lut, lo, hi, 'to right') };
});

const remoteRow = computed<RemoteRow | null>(() => {
  const s = single.value;
  const source = s && props.sources.find((src) => src.id === s.layer.id);
  const remote = source && props.doc.remote[source.id];
  const runtime = source && props.status.remote[source.id];
  if (!s || !source || !remote || !runtime) return null;
  return {
    id: source.id,
    label: source.label,
    attribution: source.attribution,
    settingsSchema: source.settingsSchema,
    livePlanning: source.livePlanning,
    visible: s.settings.visible,
    showOutline: remote.outline,
    state: runtime.state,
    legend: runtime.legend,
  };
});

/** A blank or wrong-typed input becomes the field's default, as the remote controller would make it. */
function setRemoteSetting(row: RemoteRow, key: string, value: unknown): void {
  const field = row.settingsSchema.find((f) => f.key === key);
  if (field) props.actions.set(['remote', row.id, 'settings', key], coerceSetting(field, value));
}

const dataNote = computed(() => {
  const layer = single.value?.layer;
  if (!layer) return '';
  if (layer.data === 'error') return `Unavailable: ${layer.error}`;
  if (layer.data === 'loading') return 'Loading…';
  if (layer.data === 'none' && layer.origin !== 'remote') return 'Loads when first shown.';
  return '';
});
</script>

<template>
  <section class="properties">
    <header>
      <div class="titles">
        <h2>{{ title }}</h2>
        <p class="subtitle">{{ subtitle }}</p>
      </div>
      <button type="button" class="link" title="Back to the scene settings" @click="actions.set(['selectedLayers'], [])">Done</button>
    </header>

    <template v-for="f in fields" :key="f.key">
      <label v-if="f.key === 'visible'" class="check">
        <input
          type="checkbox"
          :checked="f.value === true"
          :indeterminate="mixed(f.value)"
          @change="setAll('visible', el($event).checked)"
        />
        {{ LABELS.visible }}
      </label>
      <label v-else-if="f.key === 'opacity'" class="field">
        <span>{{ LABELS.opacity }}: {{ mixed(f.value) ? 'mixed' : `${Math.round((f.value as number) * 100)}%` }}</span>
        <input type="range" min="0" max="1" step="0.05" :value="mixed(f.value) ? 1 : f.value" @input="setAll('opacity', el($event).valueAsNumber)" />
      </label>
      <label v-else-if="f.key === 'pointSize' || f.key === 'width'" class="field">
        <span>{{ LABELS[f.key] }}: {{ mixed(f.value) ? 'mixed' : `${f.value} px` }}</span>
        <input
          type="range"
          :min="(f.key === 'width' ? LINE_WIDTH_RANGE : POINT_SIZE_RANGE)[0]"
          :max="(f.key === 'width' ? LINE_WIDTH_RANGE : POINT_SIZE_RANGE)[1]"
          step="1"
          :value="mixed(f.value) ? 1 : f.value"
          @input="setAll(f.key, el($event).valueAsNumber)"
        />
      </label>
      <label v-else-if="f.key === 'color'" class="row">
        <span>{{ LABELS.color }}<template v-if="mixed(f.value)"> (mixed)</template></span>
        <input type="color" :value="mixed(f.value) ? '#808080' : f.value" @input="setAll('color', el($event).value)" />
      </label>
      <label v-else-if="f.key === 'colormap'" class="row">
        <span>{{ LABELS.colormap }}</span>
        <select :value="mixed(f.value) ? '' : f.value" @change="setAll('colormap', ($event.target as HTMLSelectElement).value)">
          <option v-if="mixed(f.value)" value="" disabled>(mixed)</option>
          <option v-for="name in COLORMAPS" :key="name" :value="name">{{ name }}</option>
        </select>
      </label>
      <template v-else-if="f.key === 'range'">
        <div class="row range">
          <span>Range</span>
          <input
            type="number"
            step="any"
            aria-label="Low end of the colormap"
            :value="Array.isArray(f.value) ? f.value[0] : ''"
            :placeholder="mixed(f.value) ? '(mixed)' : ownRange ? formatValue(ownRange[0]) : 'auto'"
            @change="setRangeEnd(0, el($event).value, f.value)"
          />
          <span>to</span>
          <input
            type="number"
            step="any"
            aria-label="High end of the colormap"
            :value="Array.isArray(f.value) ? f.value[1] : ''"
            :placeholder="mixed(f.value) ? '(mixed)' : ownRange ? formatValue(ownRange[1]) : 'auto'"
            @change="setRangeEnd(1, el($event).value, f.value)"
          />
        </div>
        <div v-if="legend" class="legend">
          <div class="bar" :style="{ background: legend.gradient }"></div>
          <div class="ends"><span>{{ legend.lo }}</span><span>{{ legend.hi }}</span></div>
        </div>
      </template>
      <template v-else-if="f.key === 'drapeTarget' && surfaceTargets.length">
        <label class="row">
          <input type="checkbox" :checked="draped(f.value)" :indeterminate="mixed(f.value)" @change="setDraped(el($event).checked)" />
          <span>Drape on a surface</span>
        </label>
        <label v-if="mixed(f.value) || draped(f.value)" class="row">
          <span>{{ LABELS.drapeTarget }}</span>
          <select :value="mixed(f.value) ? '' : f.value" @change="setAll('drapeTarget', ($event.target as HTMLSelectElement).value)">
            <option v-if="mixed(f.value)" value="" disabled>(mixed)</option>
            <option v-for="t in surfaceTargets" :key="t.id" :value="t.id">{{ t.label }}</option>
          </select>
        </label>
      </template>
      <label v-else-if="f.key === 'elevation' && !draped(drapeField?.value)" class="row">
        <span>Elevation, ft</span>
        <input
          type="number"
          step="any"
          :value="mixed(f.value) || f.value === null ? '' : f.value"
          :placeholder="mixed(f.value) ? '(mixed)' : 'top of data'"
          @change="setElevation(el($event).value)"
        />
      </label>
    </template>

    <RemoteControls
      v-if="remoteRow"
      :row="remoteRow"
      @fetch="actions.fetchRemote(remoteRow.id)"
      @check="actions.checkRemote(remoteRow.id)"
      @cancel="actions.cancelRemote(remoteRow.id)"
      @setting="(key, value) => setRemoteSetting(remoteRow!, key, value)"
      @outline="actions.set(['remote', remoteRow.id, 'outline'], $event)"
    />

    <template v-if="single">
      <p v-if="dataNote" class="note" :class="{ error: single.layer.data === 'error' }">{{ dataNote }}</p>
      <p v-if="single.layer.attribution" class="note">{{ single.layer.attribution }}</p>
      <button v-if="single.layer.origin === 'put'" type="button" class="remove" @click="actions.removeLayer(single.layer.id)">
        Remove layer
      </button>
    </template>
  </section>
</template>

<style scoped>
.properties {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 0.5rem;
}

.titles {
  min-width: 0;
}

h2 {
  margin: 0;
  font-size: 0.95rem;
  overflow-wrap: anywhere;
}

.subtitle {
  margin: 0;
  font-size: 0.75rem;
  opacity: 0.7;
}

button.link {
  background: none;
  border: none;
  color: #9cf;
  cursor: pointer;
  padding: 0;
  font: inherit;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}

.check {
  display: flex;
  align-items: center;
  gap: 0.35rem;
}

.row {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}

.range input {
  width: 5.5em;
  min-width: 0;
}

.legend .bar {
  height: 10px;
  border-radius: 2px;
}

.legend .ends {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  opacity: 0.8;
}

.row select {
  flex: 1;
  min-width: 0;
}

.row input[type='color'] {
  width: 2rem;
  height: 1.2rem;
  padding: 0;
  border: none;
  background: none;
}

.note {
  margin: 0;
  font-size: 0.75rem;
  opacity: 0.7;
  overflow-wrap: anywhere;
}

.note.error {
  color: #f88;
  opacity: 1;
}

.remove {
  align-self: flex-start;
}
</style>
