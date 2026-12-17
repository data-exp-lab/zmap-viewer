<script setup lang="ts">
import { ref } from 'vue';
import type { ViewerDocument } from '../model/document';
import { COLORMAPS, formatFeet } from '../scene/colorMap';
import type { EngineStatus } from '../scene/engine';
import { desktop } from '../desktop';
import type { PanelActions } from './ViewerPanel.vue';
import type { ThemeChoice } from '../theme';

/** What applies to the whole scene: shown when no layer is selected. */
const props = defineProps<{
  doc: ViewerDocument;
  status: EngineStatus;
  viewMessage: string;
  actions: PanelActions;
  /** Inside another app: no view links to this page. */
  embedded?: boolean;
  /** The theme choice to offer, or null for none. */
  themeChoice?: ThemeChoice | null;
  /** Whether the Python panel is open, or null when it is not offered. */
  pythonOpen?: boolean | null;
}>();
const emit = defineEmits<{ 'update:themeChoice': [choice: ThemeChoice]; 'update:pythonOpen': [open: boolean] }>();

const viewPicker = ref<HTMLInputElement | null>(null);
/** The desktop app saves scenes: the view plus where its data is. */
const viewWord = desktop ? 'scene' : 'view';

function openViewClicked(): void {
  if (props.actions.chooseView) props.actions.chooseView();
  else viewPicker.value?.click();
}
const linkCopied = ref(false);

const set = (path: string[], value: unknown) => props.actions.set(path, value);
const input = (e: Event) => e.target as HTMLInputElement;

function pickView(e: Event): void {
  const file = input(e).files?.[0];
  input(e).value = '';
  if (file) props.actions.openView(file);
}

async function copyLink(): Promise<void> {
  await props.actions.copyViewLink();
  linkCopied.value = true;
  setTimeout(() => (linkCopied.value = false), 1500);
}
</script>

<template>
  <section class="scene">
    <h2>Scene</h2>
    <label class="field">
      <span>Vertical exaggeration: {{ doc.scene.verticalExaggeration }}×</span>
      <input
        type="range"
        min="1"
        max="100"
        step="1"
        :value="doc.scene.verticalExaggeration"
        @input="set(['scene', 'verticalExaggeration'], input($event).valueAsNumber)"
      />
    </label>

    <fieldset class="field coloring">
      <legend>Coloring</legend>
      <label>
        <input
          type="radio"
          value="unit"
          :checked="doc.scene.colorMode === 'unit'"
          @change="set(['scene', 'colorMode'], 'unit')"
        />
        Unit color
      </label>
      <label>
        <input
          type="radio"
          value="elevation"
          :checked="doc.scene.colorMode === 'elevation'"
          @change="set(['scene', 'colorMode'], 'elevation')"
        />
        Elevation
      </label>
    </fieldset>

    <template v-if="doc.scene.colorMode === 'elevation'">
      <label class="colormap">
        <span>Colormap</span>
        <select
          :value="doc.scene.colormap"
          @change="set(['scene', 'colormap'], ($event.target as HTMLSelectElement).value)"
        >
          <option v-for="name in COLORMAPS" :key="name" :value="name">{{ name }}</option>
        </select>
      </label>

      <label class="shared-scale">
        <input
          type="checkbox"
          :checked="doc.scene.surfacesShareScale"
          @change="set(['scene', 'surfacesShareScale'], input($event).checked)"
        />
        Share color scale with remote layers
      </label>

      <div class="legend">
        <div class="legend-bar" :style="{ background: status.legend.gradient }"></div>
        <div class="legend-labels">
          <span>{{ formatFeet(status.legend.range[1]) }}</span>
          <span>{{ formatFeet((status.legend.range[0] + status.legend.range[1]) / 2) }}</span>
          <span>{{ formatFeet(status.legend.range[0]) }}</span>
        </div>
      </div>
    </template>

    <div class="view-file">
      <button type="button" class="reset" @click="actions.resetCamera()">Reset camera</button>
      <button
        v-if="pythonOpen !== null && pythonOpen !== undefined"
        type="button"
        :aria-pressed="pythonOpen"
        title="Work on the layers in Python (Pyodide)"
        @click="emit('update:pythonOpen', !pythonOpen)"
      >
        Python…
      </button>
    </div>

    <label v-if="themeChoice" class="field theme">
      Theme
      <select :value="themeChoice" @change="emit('update:themeChoice', input($event).value as ThemeChoice)">
        <option value="auto">Same as system</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </label>

    <div class="view-file">
      <button
        type="button"
        :title="desktop ? 'Save this scene: the view and where its data is' : 'Download this view as a JSON file'"
        @click="actions.saveView()"
      >
        Save {{ viewWord }}
      </button>
      <button
        type="button"
        :title="desktop ? 'Open a saved scene or view' : 'Open a saved view (JSON, up to 1 MB)'"
        @click="openViewClicked"
      >
        Open {{ viewWord }}…
      </button>
      <button v-if="!embedded" type="button" title="Copy a link that opens this view" @click="copyLink">
        {{ linkCopied ? 'Copied' : 'Copy view link' }}
      </button>
      <input ref="viewPicker" type="file" accept=".json,application/json" hidden @change="pickView" />
    </div>
    <p v-if="viewMessage" class="view-message" role="alert">{{ viewMessage }}</p>
  </section>
</template>

<style scoped>
.scene {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}

h2 {
  margin: 0;
  font-size: 0.95rem;
}

.shared-scale {
  font-size: 0.8rem;
}

.colormap {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}

.colormap select {
  flex: 1;
  min-width: 0;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}

.coloring {
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
  padding: 0.3rem 0.5rem;
  flex-direction: row;
  gap: 0.8rem;
}

.coloring legend {
  padding: 0 0.2rem;
}

.legend {
  display: flex;
  gap: 0.5rem;
  height: 8rem;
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

button.reset {
  align-self: flex-start;
}

.view-file {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3rem;
}

.view-message {
  margin: 0;
  font-size: 0.8rem;
  color: var(--zv-warn);
}
</style>
