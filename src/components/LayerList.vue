<script setup lang="ts">
import { computed } from 'vue';
import type { LayerOrigin } from '../data/layerData';
import type { Change, ViewerDocument } from '../model/document';
import { selectLayers, setOnLayers, type SelectMode } from '../model/layerSelection';
import type { EngineStatus, LayerStatus } from '../scene/engine';

/** Every layer, grouped by where it came from: visibility here, everything else in the properties panel. */
const props = defineProps<{ doc: ViewerDocument; status: EngineStatus }>();
const emit = defineEmits<{ apply: [changes: Change[]] }>();

const GROUPS: { origin: LayerOrigin; label: string }[] = [
  { origin: 'dataset', label: 'Dataset' },
  { origin: 'put', label: 'Added' },
  { origin: 'bundled', label: 'Reference' },
  { origin: 'remote', label: 'Remote' },
];

interface Row {
  layer: LayerStatus;
  visible: boolean;
  /** Loading, fetching or planning. */
  busy: boolean;
  error: string;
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
    return { origin, label, rows, all: rows.length > 0 && rows.every((r) => r.visible), some: rows.some((r) => r.visible) };
  }).filter((g) => g.rows.length > 0),
);

const order = computed(() => groups.value.flatMap((g) => g.rows.map((r) => r.layer.id)));
const selected = computed(() => new Set(props.doc.selectedLayers));

function select(id: string, e: MouseEvent): void {
  const mode: SelectMode = e.shiftKey ? 'range' : e.ctrlKey || e.metaKey ? 'toggle' : 'replace';
  emit('apply', [{ path: ['selectedLayers'], value: selectLayers(props.doc.selectedLayers, order.value, id, mode) }]);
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
      <div
        v-for="r in g.rows"
        :key="r.layer.id"
        class="row"
        :class="{ selected: selected.has(r.layer.id) }"
        role="option"
        :aria-selected="selected.has(r.layer.id)"
      >
        <input type="checkbox" :checked="r.visible" :aria-label="`Show ${r.layer.label}`" @change="setVisible([r.layer.id], checked($event))" />
        <button type="button" class="name" :title="`${r.layer.label} (${r.layer.kind})`" @click="select(r.layer.id, $event)">
          <span v-if="r.layer.kind === 'surface'" class="swatch" :style="{ background: r.layer.color ?? '#9a9a9a' }"></span>
          <span v-else class="glyph" :class="r.layer.kind" aria-hidden="true"></span>
          <span class="label">{{ r.layer.label }}</span>
        </button>
        <span v-if="r.busy" class="spinner" aria-label="Loading"></span>
        <span v-else-if="r.error" class="error" :title="r.error" aria-label="Error">!</span>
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

.swatch,
.glyph {
  flex: none;
  width: 0.8rem;
  height: 0.8rem;
  border-radius: 2px;
}

.swatch {
  border: 1px solid rgba(255, 255, 255, 0.4);
}

.glyph.image {
  background: linear-gradient(135deg, #4e79a7, #e15759 55%, #edc948);
}

.glyph.lines {
  background: linear-gradient(135deg, transparent 44%, #ddd 44%, #ddd 56%, transparent 56%);
}

.glyph.points {
  background: radial-gradient(circle, #ddd 1.2px, transparent 1.6px) 0 0 / 4px 4px;
}

.error {
  color: #f88;
  font-weight: 700;
  padding: 0 0.2rem;
}

.spinner {
  flex: none;
  width: 0.6rem;
  height: 0.6rem;
  border-radius: 50%;
  border: 2px solid rgba(255, 255, 255, 0.3);
  border-top-color: #9cf;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
