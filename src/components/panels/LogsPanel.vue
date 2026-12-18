<script setup lang="ts">
/** The selected holes' logs (HoleLogs.vue), in the bottom dock. */
import { computed, defineAsyncComponent } from 'vue';
import type { Hole, HoleSet } from '@data-exp-lab/formats';
import type { LogHole } from '../../analysis/logs';
import type { ViewerContext } from '../../plugins/types';

// Loads Vega only when the logs are first opened.
const HoleLogs = defineAsyncComponent(() => import('../HoleLogs.vue'));

const props = defineProps<{ ctx: ViewerContext }>();
const emit = defineEmits<{ close: [] }>();

const holes = (ids?: readonly string[]): LogHole[] => props.ctx.engine()?.holes(ids) ?? [];
const demGround = (set: HoleSet): Promise<Map<Hole, number>> =>
  props.ctx.engine()?.demGround(set) ?? Promise.reject(new Error('no scene'));
const any = computed(() => props.ctx.status.value !== null && holes(props.ctx.doc.value.selectedLayers).length > 0);
</script>

<template>
  <HoleLogs
    v-if="any && ctx.status.value"
    :doc="ctx.doc.value"
    :status="ctx.status.value"
    :holes="holes"
    :dem-ground="demGround"
    :theme="ctx.theme.value"
    @apply="ctx.actions.apply"
    @frame="ctx.actions.frameLayers"
    @close="emit('close')"
  />
  <p v-else class="empty">Select drilled holes, in the layer list or by clicking them in the scene, to see their logs here.</p>
</template>

<style scoped>
.empty {
  margin: 1rem;
  color: var(--zv-muted);
}
</style>
