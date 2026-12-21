<script setup lang="ts">
/** A summary of the scene: what the dataset is, where it lies, and what it holds. */
import { computed } from 'vue';
import type { LayerKind } from '@data-exp-lab/layers';
import type { ViewerContext } from '../../plugins/types';
import { formatFeet } from '@data-exp-lab/layers';

const props = defineProps<{ ctx: ViewerContext }>();

const info = computed(() => (props.ctx.status.value?.phase === 'ready' ? (props.ctx.engine()?.sceneInfo() ?? null) : null));
const KIND_NAMES: Record<LayerKind, [string, string]> = {
  surface: ['surface', 'surfaces'],
  image: ['image', 'images'],
  lines: ['line layer', 'line layers'],
  points: ['point layer', 'point layers'],
  hole: ['drilled hole', 'drilled holes'],
  mesh: ['mesh layer', 'mesh layers'],
};
const counts = computed(() => {
  const c = new Map<LayerKind, number>();
  for (const l of props.ctx.status.value?.layers ?? []) if (l.origin !== 'bundled') c.set(l.kind, (c.get(l.kind) ?? 0) + 1);
  return [...c].map(([kind, n]) => `${n} ${KIND_NAMES[kind][n === 1 ? 0 : 1]}`).join(', ');
});

function length(units: number): string {
  const m = info.value?.crs ? units * info.value.crs.linearUnitMeters : null;
  if (m === null) return `${Math.round(units).toLocaleString()} units`;
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}
const size = computed(() => {
  const b = info.value?.bounds;
  return b ? `${length(b[1] - b[0])} east–west × ${length(b[3] - b[2])} north–south` : '';
});
const lonLat = computed(() => {
  const c = info.value?.centerLonLat;
  if (!c) return '';
  return `${Math.abs(c[1]).toFixed(4)}° ${c[1] >= 0 ? 'N' : 'S'}, ${Math.abs(c[0]).toFixed(4)}° ${c[0] >= 0 ? 'E' : 'W'}`;
});
const unitName = computed(() => {
  const m = info.value?.crs?.linearUnitMeters;
  if (m === undefined) return '';
  if (Math.abs(m - 1) < 1e-9) return 'metre';
  if (Math.abs(m - 0.3048006096) < 1e-9) return 'US survey foot';
  if (Math.abs(m - 0.3048) < 1e-9) return 'foot';
  return `${m} m`;
});
</script>

<template>
  <dl v-if="info" class="info">
    <dt>Dataset</dt>
    <dd>{{ ctx.host.datasetName }}</dd>
    <dt>Holds</dt>
    <dd>{{ counts || 'nothing yet' }}</dd>
    <dt>Coordinate system</dt>
    <dd>{{ info.crs ? info.crs.name || 'unnamed' : 'none (no .prj): remote layers and geographic data are unavailable' }}</dd>
    <template v-if="info.crs">
      <dt>Horizontal unit</dt>
      <dd>{{ unitName }}</dd>
    </template>
    <template v-if="info.crs?.datumWarning">
      <dt>Datum</dt>
      <dd class="warning">{{ info.crs.datumWarning }}</dd>
    </template>
    <dt>Extent</dt>
    <dd>{{ size }}</dd>
    <template v-if="lonLat">
      <dt>Centre</dt>
      <dd>{{ lonLat }}</dd>
    </template>
    <dt>Elevations</dt>
    <dd>{{ formatFeet(info.bounds[4]) }} to {{ formatFeet(info.bounds[5]) }}</dd>
    <dt>Vertical exaggeration</dt>
    <dd>{{ ctx.doc.value.scene.verticalExaggeration }}×</dd>
  </dl>
  <p v-else class="muted">No dataset is loaded.</p>
</template>

<style scoped>
.info {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 0.35rem 1rem;
  margin: 0;
}
dt {
  color: var(--zv-muted);
}
dd {
  margin: 0;
  overflow-wrap: anywhere;
}
.warning {
  color: var(--zv-warn);
}
.muted {
  color: var(--zv-muted);
}
</style>
