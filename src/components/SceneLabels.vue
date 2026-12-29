<script setup lang="ts">
/** Labels in the scene (the scale bar's, a measurement's length), kept in place on screen as the view changes. */
import { onBeforeUnmount, shallowRef, watch } from 'vue';
import type { PlacedLabel } from '@data-exp-lab/layers';
import type { SceneEngine } from '../scene/engine';

const props = defineProps<{ engine: SceneEngine | null }>();

const labels = shallowRef<PlacedLabel[]>([]);
const path = shallowRef<string | null>(null);
let stop: (() => void) | null = null;

watch(
  () => props.engine,
  (engine) => {
    stop?.();
    stop = null;
    labels.value = [];
    path.value = null;
    if (!engine) return;
    const refresh = () => {
      const next = engine.sceneLabels();
      // Most frames, nothing is labelled: leave the list alone.
      if (next.length || labels.value.length) labels.value = next;
      const p = engine.measureScreenPath()?.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ') ?? null;
      if (p !== path.value) path.value = p;
    };
    stop = engine.onFrame(refresh);
    requestAnimationFrame(refresh);
  },
  { immediate: true },
);

onBeforeUnmount(() => stop?.());
</script>

<template>
  <div class="scene-labels" aria-hidden="true">
    <svg v-if="path" class="measure-line">
      <polyline :points="path" />
    </svg>
    <span
      v-for="(l, k) in labels"
      :key="k"
      :class="l.kind"
      :style="{ transform: `translate(${Math.round(l.x)}px, ${Math.round(l.y)}px)` }"
    >{{ l.text }}</span>
  </div>
</template>

<style scoped>
.scene-labels {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
}
.measure-line {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
}
.measure-line polyline {
  fill: none;
  stroke: #ffd140;
  stroke-width: 1.5;
  stroke-dasharray: 5 4;
  filter: drop-shadow(0 0 1px #000);
}
span {
  position: absolute;
  left: 0;
  top: 0;
  white-space: nowrap;
  font: 11px system-ui, sans-serif;
  font-variant-numeric: tabular-nums;
  color: var(--zv-text);
  text-shadow: 0 0 2px var(--zv-page-bg), 0 0 2px var(--zv-page-bg), 0 0 4px var(--zv-page-bg);
  /* Beside the post, vertically centred on its point; past an arm's end. */
  margin: -0.65em 0 0 10px;
}
span.arm {
  margin: -1.6em 0 0 4px;
}
span.measure {
  margin: -1.9em 0 0 0;
  font-weight: 600;
}
</style>
