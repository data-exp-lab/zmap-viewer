<script setup lang="ts">
import type { BoundarySettings } from '../model/document';
import { FLAT_TARGET_ID } from '../scene/boundaries/drape';
import type { BoundaryRuntime } from '../scene/engine';

const props = defineProps<{
  settings: BoundarySettings;
  runtime: BoundaryRuntime;
}>();

const emit = defineEmits<{ set: [path: string[], value: unknown] }>();

const kinds = [
  { kind: 'state', label: 'State lines' },
  { kind: 'county', label: 'County lines' },
] as const;

const input = (e: Event) => e.target as HTMLInputElement;
const targetId = () => props.settings.drapeTarget ?? props.runtime.targets[0]?.id ?? FLAT_TARGET_ID;
</script>

<template>
  <section class="boundaries">
    <h2>Boundaries</h2>
    <div v-for="{ kind, label } in kinds" :key="kind" class="line-row">
      <label class="toggle">
        <input
          type="checkbox"
          :checked="settings[kind].visible"
          @change="emit('set', ['boundaries', kind, 'visible'], input($event).checked)"
        />
        {{ label }}
      </label>
      <input
        type="color"
        :value="settings[kind].color"
        :title="`${label} color`"
        @input="emit('set', ['boundaries', kind, 'color'], input($event).value)"
      />
      <input
        type="range"
        min="1"
        max="8"
        step="1"
        :value="settings[kind].width"
        :title="`${label} width ${settings[kind].width} px`"
        @input="emit('set', ['boundaries', kind, 'width'], input($event).valueAsNumber)"
      />
    </div>
    <label class="drape">
      <span>Drape on</span>
      <select
        :value="targetId()"
        @change="emit('set', ['boundaries', 'drapeTarget'], ($event.target as HTMLSelectElement).value)"
      >
        <option v-for="t in runtime.targets" :key="t.id" :value="t.id">{{ t.label }}</option>
      </select>
    </label>
    <p v-if="runtime.status === 'loading'" class="note">Loading boundaries…</p>
    <p v-else-if="runtime.status === 'error'" class="note error">Boundaries unavailable: {{ runtime.error }}</p>
    <p v-else-if="runtime.status === 'ready'" class="note" :title="runtime.attribution">US Census cartographic boundaries</p>
  </section>
</template>

<style scoped>
.boundaries {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  border-top: 1px solid var(--zv-rule);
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
  color: var(--zv-error);
  opacity: 1;
}
</style>
