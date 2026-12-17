<script setup lang="ts">
import { computed } from 'vue';
import type { ViewerDocument } from '../model/document';
import { FLAT_TARGET_ID } from '../scene/boundaries/drape';
import type { EngineStatus } from '../scene/engine';

/** Every image layer, each draped on its own surface. */
const props = defineProps<{ doc: ViewerDocument; status: EngineStatus }>();
const emit = defineEmits<{ set: [path: string[], value: unknown] }>();

const rows = computed(() =>
  props.status.layers.flatMap((layer) => {
    const s = props.doc.layers[layer.id];
    return s?.kind === 'image' ? [{ layer, s, target: s.drapeTarget ?? props.status.drapeTargets[0]?.id ?? FLAT_TARGET_ID }] : [];
  }),
);

const input = (e: Event) => e.target as HTMLInputElement;
</script>

<template>
  <section v-if="rows.length" class="images">
    <h2>Images</h2>
    <template v-for="{ layer, s, target } in rows" :key="layer.id">
      <div class="image-row">
        <label class="toggle">
          <input type="checkbox" :checked="s.visible" @change="emit('set', ['layers', layer.id, 'visible'], input($event).checked)" />
          {{ layer.label }}
        </label>
        <input
          type="range"
          min="0"
          max="1"
          step="0.05"
          :value="s.opacity"
          :disabled="!s.visible"
          :title="`Opacity ${Math.round(s.opacity * 100)}%`"
          @input="emit('set', ['layers', layer.id, 'opacity'], input($event).valueAsNumber)"
        />
      </div>
      <label v-if="s.visible && status.drapeTargets.length" class="drape">
        <span>Drape on</span>
        <select :value="target" @change="emit('set', ['layers', layer.id, 'drapeTarget'], ($event.target as HTMLSelectElement).value)">
          <option v-for="t in status.drapeTargets" :key="t.id" :value="t.id">{{ t.label }}</option>
        </select>
      </label>
      <p v-if="layer.data === 'loading'" class="note">Loading {{ layer.label }}…</p>
      <p v-else-if="layer.data === 'error'" class="note error">{{ layer.label }} unavailable: {{ layer.error }}</p>
    </template>
  </section>
</template>

<style scoped>
.images {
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

.image-row {
  display: grid;
  grid-template-columns: 1fr 4.5rem;
  align-items: center;
  gap: 0.4rem;
}

.image-row input[type='range'] {
  width: 100%;
}

.toggle {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.drape {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  margin-left: 1.4rem;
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
