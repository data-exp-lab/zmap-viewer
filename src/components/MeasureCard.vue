<script setup lang="ts">
/** The measuring tool's readout: what to click next, and the distances once two points are set. */
import { onBeforeUnmount, onMounted } from 'vue';
import type { MeasureStatus, SceneEngine } from '../scene/engine';

const props = defineProps<{ engine: SceneEngine | null; measure: MeasureStatus }>();

const done = () => props.engine?.setMeasuring(false);

function onKey(e: KeyboardEvent): void {
  const t = e.target as HTMLElement | null;
  if (e.key !== 'Escape' || t?.closest('input, textarea, select, [contenteditable]')) return;
  done();
}
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));

const where = (k: number): string => props.measure.on[k] ?? 'the scene';
</script>

<template>
  <section class="measure-card" aria-label="Measure" aria-live="polite">
    <header>
      <strong>Measure</strong>
      <button type="button" title="Stop measuring (Esc)" @click="done">Done</button>
    </header>
    <p v-if="measure.points.length === 0" class="hint">Click a point in the scene.</p>
    <p v-else-if="measure.points.length === 1" class="hint">From {{ where(0) }}. Click a second point.</p>
    <template v-else>
      <p class="hint">From {{ where(0) }} to {{ where(1) }}. Click again to start over.</p>
      <dl>
        <template v-for="[k, v] in measure.rows" :key="k">
          <dt>{{ k }}</dt>
          <dd>{{ v }}</dd>
        </template>
      </dl>
    </template>
  </section>
</template>

<style scoped>
.measure-card {
  position: absolute;
  top: 0.75rem;
  left: 0.75rem;
  z-index: 2;
  min-width: 14rem;
  max-width: 20rem;
  padding: 0.5rem 0.65rem;
  border-radius: 6px;
  background: var(--zv-panel-bg);
  color: var(--zv-text);
  border: 1px solid var(--zv-rule);
  font-size: 0.85rem;
}
header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.5rem;
}
.hint {
  margin: 0.35rem 0 0;
  color: var(--zv-muted);
}
dl {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 0.15rem 0.75rem;
  margin: 0.45rem 0 0;
}
dt {
  color: var(--zv-muted);
}
dd {
  margin: 0;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
</style>
