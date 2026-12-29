<script setup lang="ts">
/**
 * The measuring tool's readout: what to click next and the distances along the path. With the
 * tool off, a measured path stays in the view, summed up in one line.
 */
import { onBeforeUnmount, onMounted } from 'vue';
import type { Measurement } from '../model/document';
import { NO_MEASUREMENT, withoutLastPoint } from '../model/measurement';
import type { MeasureStatus, SceneEngine } from '../scene/engine';

/** `measurement` is the document's; `measure` the engine's readout of it. */
const props = defineProps<{ engine: SceneEngine | null; measure: MeasureStatus; measurement: Measurement }>();
const emit = defineEmits<{ change: [measurement: Measurement] }>();

const done = () => props.engine?.setMeasuring(false);
const edit = () => props.engine?.setMeasuring(true);
const clear = () => emit('change', NO_MEASUREMENT);
function removeLast(): void {
  if (props.measurement.points.length) emit('change', withoutLastPoint(props.measurement));
}

function onKey(e: KeyboardEvent): void {
  const t = e.target as HTMLElement | null;
  if (!props.measure.active || t?.closest('input, textarea, select, [contenteditable]')) return;
  if (e.key === 'Escape') done();
  else if (e.key === 'Backspace') {
    e.preventDefault();
    removeLast();
  }
}
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));

const where = (k: number): string => props.measure.on[k] ?? 'the scene';
const summary = (): string => props.measure.rows[0]?.[1] ?? 'one point';
</script>

<template>
  <section v-if="measure.active" class="measure-card" aria-label="Measure" aria-live="polite">
    <header>
      <strong>Measure</strong>
      <button type="button" title="Stop measuring; the path stays in the view (Esc)" @click="done">Done</button>
    </header>
    <p v-if="measure.points.length === 0" class="hint">Click points in the scene to measure along them.</p>
    <p v-else-if="measure.points.length === 1" class="hint">From {{ where(0) }}. Click the next point.</p>
    <template v-else>
      <p class="hint">From {{ where(0) }} to {{ where(measure.points.length - 1) }}. Click to go on.</p>
      <dl>
        <template v-for="[k, v] in measure.rows" :key="k">
          <dt>{{ k }}</dt>
          <dd>{{ v }}</dd>
        </template>
      </dl>
    </template>
    <div v-if="measure.points.length" class="actions">
      <button type="button" title="Take the last point off (Backspace)" @click="removeLast">Remove last point</button>
      <button type="button" title="Start a new path" @click="clear">Clear</button>
    </div>
  </section>
  <section v-else class="measure-pill" aria-label="Measurement">
    <span>Measured: <strong>{{ summary() }}</strong></span>
    <button type="button" title="Show the readout and add points" @click="edit">Edit</button>
    <button type="button" title="Take the measurement out of the view" @click="clear">Clear</button>
  </section>
</template>

<style scoped>
.measure-card,
.measure-pill {
  position: absolute;
  top: 0.75rem;
  left: 0.75rem;
  z-index: 2;
  border-radius: 6px;
  background: var(--zv-panel-bg);
  color: var(--zv-text);
  border: 1px solid var(--zv-rule);
  font-size: 0.85rem;
}
.measure-card {
  min-width: 15rem;
  max-width: 21rem;
  padding: 0.5rem 0.65rem;
}
.measure-pill {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.3rem 0.5rem;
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
.actions {
  display: flex;
  gap: 0.4rem;
  margin-top: 0.5rem;
}
</style>
