<script lang="ts">
import type { RemoteState } from '../remote/controller';
import type { SettingField } from '../remote/types';
import type { ColormapName } from '../scene/colorMap';

export interface RemoteRow {
  id: string;
  label: string;
  attribution: string;
  settingsSchema: SettingField[];
  /** False when the plan is only made on request ("Check points in view"). */
  livePlanning: boolean;
  visible: boolean;
  /** Draw the area the source's heuristic would fetch for the current view. */
  showOutline: boolean;
  pointSize: number;
  opacity: number;
  colormap: ColormapName;
  state: RemoteState<object>;
  /** The layer's own color scale, once it has data. */
  legend: { range: [number, number]; gradient: string } | null;
}
</script>

<script setup lang="ts">
import { computed } from 'vue';
import { statusLines } from '../remote/format';
import { COLORMAPS, formatFeet } from '../scene/colorMap';

const props = defineProps<{ row: RemoteRow }>();
const emit = defineEmits<{
  visible: [visible: boolean];
  fetch: [];
  check: [];
  cancel: [];
  setting: [key: string, value: unknown];
  pointSize: [px: number];
  opacity: [opacity: number];
  colormap: [name: ColormapName];
  outline: [show: boolean];
}>();

const busy = computed(
  () => props.row.state.status === 'loading' || props.row.state.status === 'planning',
);

const confirmFetch = computed(() => props.row.state.status === 'over-budget' && props.row.state.planCurrent);

const lines = computed(() => statusLines(props.row.state, { livePlanning: props.row.livePlanning }));

function settingValue(key: string): unknown {
  return (props.row.state.settings as Record<string, unknown>)[key];
}

function input(event: Event): HTMLInputElement {
  return event.target as HTMLInputElement;
}

function changeNumber(key: string, event: Event): void {
  const el = input(event);
  emit('setting', key, el.valueAsNumber);
  // The value may have been clamped to what it already was, which would not redraw the input.
  el.value = String(settingValue(key));
}
</script>

<template>
  <li class="remote-row">
    <div class="head">
      <label class="toggle">
        <input type="checkbox" :checked="row.visible" @change="emit('visible', input($event).checked)" />
        <span class="label">{{ row.label }}</span>
      </label>
      <template v-if="busy">
        <span class="spinner" aria-hidden="true"></span>
        <button type="button" @click="emit('cancel')">Cancel</button>
      </template>
      <button v-if="!row.livePlanning" type="button" :disabled="busy" @click="emit('check')">
        Check points in view
      </button>
      <button v-if="!busy" type="button" @click="emit('fetch')">
        {{ confirmFetch ? 'Fetch anyway' : 'Fetch' }}
      </button>
    </div>
    <div role="status">
      <p v-if="lines.current" class="status">{{ lines.current }}</p>
      <p class="status" :class="{ error: row.state.status === 'error', warning: confirmFetch }">
        {{ lines.next }}
      </p>
    </div>
    <p v-if="row.state.plan?.summary && (row.state.planCurrent || row.livePlanning)" class="note">{{ row.state.plan.summary }}</p>

    <div class="display">
      <input
        type="range"
        min="0"
        max="1"
        step="0.05"
        :value="row.opacity"
        :disabled="!row.visible"
        :title="`Opacity ${Math.round(row.opacity * 100)}%`"
        aria-label="Opacity"
        @input="emit('opacity', input($event).valueAsNumber)"
      />
      <select
        :value="row.colormap"
        title="Colormap"
        aria-label="Colormap"
        @change="emit('colormap', ($event.target as HTMLSelectElement).value as ColormapName)"
      >
        <option v-for="name in COLORMAPS" :key="name" :value="name">{{ name }}</option>
      </select>
    </div>

    <label class="outline">
      <input type="checkbox" :checked="row.showOutline" @change="emit('outline', input($event).checked)" />
      Show fetch area
    </label>

    <details>
      <summary>Settings</summary>
      <div class="settings">
        <p v-if="row.state.plan?.detailText && (row.state.planCurrent || row.livePlanning)" class="note">
          {{ row.state.plan.detailText }}
        </p>
        <template v-for="f in row.settingsSchema" :key="f.key">
          <label v-if="f.type === 'checkbox'">
            <input
              type="checkbox"
              :checked="settingValue(f.key) === true"
              @change="emit('setting', f.key, input($event).checked)"
            />
            {{ f.label }}
          </label>
          <label v-else>
            {{ f.label }}
            <input
              type="number"
              :min="f.min"
              :max="f.max"
              :step="f.step"
              :value="settingValue(f.key)"
              @change="changeNumber(f.key, $event)"
            />
            {{ f.unit }}
            <span v-if="row.state.plan?.settingNotes?.[f.key]" class="note">
              {{ row.state.plan.settingNotes[f.key] }}
            </span>
          </label>
        </template>
        <label>
          Point size: {{ row.pointSize }} px
          <input
            type="range"
            min="1"
            max="8"
            step="1"
            :value="row.pointSize"
            @input="emit('pointSize', input($event).valueAsNumber)"
          />
        </label>
      </div>
    </details>

    <div v-if="row.visible && row.legend" class="legend">
      <div class="legend-bar" :style="{ background: row.legend.gradient }"></div>
      <div class="legend-labels">
        <span>{{ formatFeet(row.legend.range[1]) }}</span>
        <span>{{ formatFeet(row.legend.range[0]) }}</span>
      </div>
    </div>
    <p class="note">{{ row.attribution }}</p>
  </li>
</template>

<style scoped>
.remote-row {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.head {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}

.toggle {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 0.35rem;
  cursor: pointer;
}

.label {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.outline {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  cursor: pointer;
}

p {
  margin: 0;
  overflow-wrap: anywhere;
}

.display {
  display: grid;
  grid-template-columns: 5rem 1fr;
  align-items: center;
  gap: 0.4rem;
}

.display input[type='range'],
.display select {
  width: 100%;
  min-width: 0;
}

.status.error {
  color: var(--zv-error);
}

.status.warning {
  color: var(--zv-warn);
}

.note {
  font-size: 0.75rem;
  opacity: 0.7;
}

summary {
  cursor: pointer;
}

.settings {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 0.25rem 0 0 0.8rem;
}

.settings input[type='number'] {
  width: 6rem;
}

.legend {
  display: flex;
  gap: 0.5rem;
  height: 5rem;
}

.legend-bar {
  width: 0.9rem;
  border-radius: 2px;
  border: 1px solid var(--zv-rule);
}

.legend-labels {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  font-variant-numeric: tabular-nums;
}

.spinner {
  width: 0.7rem;
  height: 0.7rem;
  border-radius: 50%;
  border: 2px solid var(--zv-rule);
  border-top-color: var(--zv-link);
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
