<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import type { Surface } from '../data/dataset';
import type { SceneTransform } from '../geo/crs';
import type { BoundaryKind, BoundaryLayer } from '../scene/boundaryLayer';
import { FLAT_TARGET_ID, flatDrapeTarget, projectLines, type BoundaryData, type DrapeTarget } from '../scene/boundaries/drape';

const props = defineProps<{
  layer: BoundaryLayer;
  transform: SceneTransform;
  /** In display order. */
  surfaces: Surface[];
  /** Highest elevation of other data shown, such as remote layers: the flat plane stays above it. */
  minTop?: number | null;
}>();

const emit = defineEmits<{ render: [] }>();

// The panel can unmount this component, so its state starts from the layer's.
const showState = ref(props.layer.isKindVisible('state'));
const showCounty = ref(props.layer.isKindVisible('county'));
/** The flat plane first, as the default. */
const targets = computed<DrapeTarget[]>(() => {
  const flat = flatDrapeTarget(props.surfaces, props.minTop);
  return flat ? [flat, ...props.surfaces] : [...props.surfaces];
});
const findTarget = (id: string): DrapeTarget | null => targets.value.find((t) => t.id === id) ?? null;
const targetId = ref(props.layer.drapeTarget?.id ?? targets.value[0]?.id ?? '');
const status = ref<'idle' | 'loading' | 'ready' | 'error'>(props.layer.hasLines ? 'ready' : 'idle');
const error = ref('');

let loading: Promise<void> | null = null;

/** The JSON is large, so it is loaded the first time a line type is turned on. */
function ensureLoaded(): Promise<void> {
  if (status.value === 'ready') return Promise.resolve();
  loading ??= (async () => {
    status.value = 'loading';
    try {
      const data = (await import('../scene/boundaries/il-boundaries.json')).default as unknown as BoundaryData;
      props.layer.setLines('state', projectLines(data.state, props.transform));
      props.layer.setLines('county', projectLines(data.county, props.transform));
      props.layer.setDrapeTarget(findTarget(targetId.value));
      props.layer.attribution = `${data.source}, ${data.vintage}`;
      status.value = 'ready';
    } catch (err) {
      console.error(err);
      error.value = err instanceof Error ? err.message : String(err);
      status.value = 'error';
      loading = null;
    }
  })();
  return loading;
}

/** Reads the checkboxes after loading, so a box cleared meanwhile stays off. */
async function applyShown(): Promise<void> {
  if (showState.value || showCounty.value) await ensureLoaded();
  const ready = status.value === 'ready';
  props.layer.setKindVisible('state', ready && showState.value);
  props.layer.setKindVisible('county', ready && showCounty.value);
  emit('render');
}

watch([showState, showCounty], () => void applyShown());

const kinds: { kind: BoundaryKind; label: string }[] = [
  { kind: 'state', label: 'State lines' },
  { kind: 'county', label: 'County lines' },
];
const shown = { state: showState, county: showCounty };
const styles = reactive({ state: props.layer.getStyle('state'), county: props.layer.getStyle('county') });

watch(
  styles,
  (s) => {
    for (const { kind } of kinds) props.layer.setStyle(kind, s[kind]);
    emit('render');
  },
  { deep: true },
);
watch(targetId, (id) => {
  if (status.value !== 'ready') return;
  props.layer.setDrapeTarget(findTarget(id));
  emit('render');
});
watch(
  () => props.minTop,
  () => {
    if (status.value !== 'ready' || targetId.value !== FLAT_TARGET_ID) return;
    props.layer.setDrapeTarget(findTarget(FLAT_TARGET_ID));
    emit('render');
  },
);
</script>

<template>
  <section class="boundaries">
    <h2>Boundaries</h2>
    <div v-for="{ kind, label } in kinds" :key="kind" class="line-row">
      <label class="toggle"><input v-model="shown[kind].value" type="checkbox" /> {{ label }}</label>
      <input v-model="styles[kind].color" type="color" :title="`${label} color`" />
      <input
        v-model.number="styles[kind].width"
        type="range"
        min="1"
        max="8"
        step="1"
        :title="`${label} width ${styles[kind].width} px`"
      />
    </div>
    <label class="drape">
      <span>Drape on</span>
      <select v-model="targetId">
        <option v-for="t in targets" :key="t.id" :value="t.id">{{ t.label }}</option>
      </select>
    </label>
    <p v-if="status === 'loading'" class="note">Loading boundaries…</p>
    <p v-else-if="status === 'error'" class="note error">Boundaries unavailable: {{ error }}</p>
    <p v-else-if="status === 'ready'" class="note" :title="layer.attribution">US Census cartographic boundaries</p>
  </section>
</template>

<style scoped>
.boundaries {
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
