<script setup lang="ts">
/** The scale bar's labels, kept beside it on screen as the view changes. */
import { onBeforeUnmount, shallowRef, watch } from 'vue';
import type { PlacedLabel } from '@data-exp-lab/layers';
import type { SceneEngine } from '../scene/engine';

const props = defineProps<{ engine: SceneEngine | null; visible: boolean }>();

const labels = shallowRef<PlacedLabel[]>([]);
let stop: (() => void) | null = null;

watch(
  () => [props.engine, props.visible] as const,
  ([engine, visible]) => {
    stop?.();
    stop = null;
    labels.value = [];
    if (!engine || !visible) return;
    const refresh = () => (labels.value = engine.scaleBarScreenLabels());
    stop = engine.onFrame(refresh);
    requestAnimationFrame(refresh);
  },
  { immediate: true },
);

onBeforeUnmount(() => stop?.());
</script>

<template>
  <div class="scale-bar-labels" aria-hidden="true">
    <span
      v-for="(l, k) in labels"
      :key="k"
      :class="l.kind"
      :style="{ transform: `translate(${Math.round(l.x)}px, ${Math.round(l.y)}px)` }"
    >{{ l.text }}</span>
  </div>
</template>

<style scoped>
.scale-bar-labels {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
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
</style>
