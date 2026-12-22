<script setup lang="ts">
import Icon from './Icon.vue';
import type { LayerStatus } from '../scene/engine';

export interface Row {
  layer: LayerStatus;
  visible: boolean;
  /** Loading, fetching or planning. */
  busy: boolean;
  error: string;
  /** How many features are in, of a layer still being read. */
  progress?: string;
  /** Has a modifier stack. */
  stacked?: boolean;
}

/** One layer in the layer list: its visibility box, and its name, which picks it. */
defineProps<{ row: Row; selected: boolean; nested?: boolean }>();
const emit = defineEmits<{ pick: [e: MouseEvent]; show: [visible: boolean] }>();
const checked = (e: Event) => (e.target as HTMLInputElement).checked;
</script>

<template>
  <div class="row" :class="{ selected, nested }" role="option" :aria-selected="selected" :data-item="`layer:${row.layer.id}`">
    <input type="checkbox" :checked="row.visible" :aria-label="`Show ${row.layer.label}`" @change="emit('show', checked($event))" />
    <button type="button" class="name" :title="`${row.layer.label} (${row.layer.kind})`" @click="emit('pick', $event)">
      <span v-if="row.layer.kind === 'surface'" class="swatch" :style="{ background: row.layer.color ?? '#9a9a9a' }"></span>
      <span v-else class="glyph" :class="row.layer.kind" aria-hidden="true"></span>
      <span class="label">{{ row.layer.label }}</span>
      <span v-if="row.stacked" class="stacked" title="Has modifiers"><Icon name="modifiers" :size="11" /></span>
    </button>
    <span v-if="row.progress" class="progress">{{ row.progress }}</span>
    <span v-if="row.busy" class="spinner" aria-label="Loading"></span>
    <span v-else-if="row.error" class="error" :title="row.error" aria-label="Error">!</span>
  </div>
</template>

<style scoped>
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

.row.nested {
  padding-left: 2.2rem;
}

.glyph.hole {
  background: linear-gradient(90deg, transparent 38%, #e15759 38%, #e15759 62%, transparent 62%) 0 0 / 100% 50% no-repeat,
    linear-gradient(90deg, transparent 38%, #4e79a7 38%, #4e79a7 62%, transparent 62%) 0 100% / 100% 50% no-repeat;
}

.swatch,
.glyph {
  flex: none;
  width: 0.8rem;
  height: 0.8rem;
  border-radius: 2px;
}

.swatch {
  border: 1px solid var(--zv-swatch-border);
}

.glyph.image {
  background: linear-gradient(135deg, #4e79a7, #e15759 55%, #edc948);
}

.glyph.lines {
  background: linear-gradient(135deg, transparent 44%, var(--zv-text) 44%, var(--zv-text) 56%, transparent 56%);
}

.glyph.points {
  background: radial-gradient(circle, var(--zv-text) 1.2px, transparent 1.6px) 0 0 / 4px 4px;
}

.glyph.mesh {
  background: linear-gradient(135deg, #b8a98c 50%, #8c7e64 50%);
  clip-path: polygon(50% 0, 100% 100%, 0 100%);
}

.error {
  color: var(--zv-error);
  font-weight: 700;
  padding: 0 0.2rem;
}

.spinner {
  flex: none;
  width: 0.6rem;
  height: 0.6rem;
  border-radius: 50%;
  border: 2px solid var(--zv-rule);
  border-top-color: var(--zv-link);
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
.progress {
  flex: none;
  font-size: 0.85em;
  opacity: 0.65;
}

.stacked {
  display: inline-flex;
  flex: none;
  margin-left: 0.25rem;
  opacity: 0.65;
}
</style>
