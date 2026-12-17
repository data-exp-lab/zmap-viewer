<script setup lang="ts">
import { computed } from 'vue';
import type { ViewerDocument } from '../model/document';
import { FLAT_TARGET_ID } from '../scene/boundaries/drape';
import type { EngineStatus } from '../scene/engine';

/** Every lines layer (the bundled boundaries, and any put in), each draped on its own surface. */
const props = defineProps<{ doc: ViewerDocument; status: EngineStatus }>();
const emit = defineEmits<{ set: [path: string[], value: unknown] }>();

const rows = computed(() =>
  props.status.layers.flatMap((layer) => {
    const s = props.doc.layers[layer.id];
    return s?.kind === 'lines' ? [{ layer, s, target: s.drapeTarget ?? props.status.drapeTargets[0]?.id ?? FLAT_TARGET_ID }] : [];
  }),
);
/** The bundled lines' credit, once loaded. */
const credit = computed(() => rows.value.find((r) => r.layer.origin === 'bundled' && r.layer.attribution)?.layer.attribution);

const input = (e: Event) => e.target as HTMLInputElement;
</script>

<template>
  <section v-if="rows.length" class="lines">
    <h2>Lines</h2>
    <template v-for="{ layer, s, target } in rows" :key="layer.id">
      <div class="line-row">
        <label class="toggle">
          <input type="checkbox" :checked="s.visible" @change="emit('set', ['layers', layer.id, 'visible'], input($event).checked)" />
          {{ layer.label }}
        </label>
        <input
          type="color"
          :value="s.color"
          :title="`${layer.label} color`"
          @input="emit('set', ['layers', layer.id, 'color'], input($event).value)"
        />
        <input
          type="range"
          min="1"
          max="8"
          step="1"
          :value="s.width"
          :title="`${layer.label} width ${s.width} px`"
          @input="emit('set', ['layers', layer.id, 'width'], input($event).valueAsNumber)"
        />
      </div>
      <label v-if="s.visible && status.drapeTargets.length" class="drape">
        <span>Drape on</span>
        <select :value="target" @change="emit('set', ['layers', layer.id, 'drapeTarget'], ($event.target as HTMLSelectElement).value)">
          <option v-for="t in status.drapeTargets" :key="t.id" :value="t.id">{{ t.label }}</option>
        </select>
      </label>
      <p v-if="layer.data === 'loading'" class="note">Loading {{ layer.label.toLowerCase() }}…</p>
      <p v-else-if="layer.data === 'error'" class="note error">{{ layer.label }} unavailable: {{ layer.error }}</p>
    </template>
    <p v-if="credit" class="note" :title="credit">US Census cartographic boundaries</p>
  </section>
</template>

<style scoped>
.lines {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  border-top: 1px solid rgba(255, 255, 255, 0.2);
  padding-top: 0.5rem;
}

h2 {
  margin: 0;
  font-size: 0.95rem;
}

.line-row {
  display: grid;
  grid-template-columns: 1fr 1.8rem 4.5rem;
  align-items: center;
  gap: 0.4rem;
}

.line-row input[type='color'] {
  width: 1.8rem;
  height: 1.2rem;
  padding: 0;
  border: none;
  background: none;
}

.line-row input[type='range'] {
  width: 100%;
}

.toggle {
  white-space: nowrap;
}

.drape {
  display: flex;
  margin-left: 1.4rem;
  align-items: center;
  gap: 0.4rem;
}

.drape select {
  flex: 1;
  min-width: 0;
}

.note {
  margin: 0;
  opacity: 0.7;
  font-size: 0.8rem;
}

.note.error {
  color: #f88;
  opacity: 1;
}
</style>
