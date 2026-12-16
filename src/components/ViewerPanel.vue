<script setup lang="ts">
import { computed, ref } from 'vue';
import type { SkippedFile } from '../data/autoLayout';
import type { ViewerDocument } from '../model/document';
import { coerceSetting } from '../remote/controller';
import type { RemoteSource } from '../remote/types';
import { COLORMAPS, formatFeet } from '../scene/colorMap';
import type { EngineStatus } from '../scene/engine';
import BoundaryControls from './BoundaryControls.vue';
import RemoteLayerRow, { type RemoteRow } from './RemoteLayerRow.vue';
import type { ThemeChoice } from '../theme';

/** What the panel can ask for besides document changes. */
export interface PanelActions {
  set(path: string[], value: unknown): void;
  resetCamera(): void;
  fetchRemote(id: string): void;
  checkRemote(id: string): void;
  cancelRemote(id: string): void;
  browse(): void;
  saveView(): void;
  openView(file: File): void;
  copyViewLink(): Promise<void>;
}

const props = defineProps<{
  doc: ViewerDocument;
  status: EngineStatus;
  sources: RemoteSource<object>[];
  skippedFiles: SkippedFile[];
  /** A problem with the last saved view opened or written. */
  viewMessage: string;
  actions: PanelActions;
  /** Inside another app, such as a notebook: no folder loading and no view links to this page. */
  embedded?: boolean;
  /** The theme choice to offer, or null for none. */
  themeChoice?: ThemeChoice | null;
  /** Whether the Python panel is open, or null when it is not offered. */
  pythonOpen?: boolean | null;
}>();
const emit = defineEmits<{ 'update:themeChoice': [choice: ThemeChoice]; 'update:pythonOpen': [open: boolean] }>();

const panelOpen = ref(true);
const viewPicker = ref<HTMLInputElement | null>(null);
const linkCopied = ref(false);

const set = (path: string[], value: unknown) => props.actions.set(path, value);
const input = (e: Event) => e.target as HTMLInputElement;

const surfaces = computed(() =>
  props.status.surfaces.flatMap((s) => {
    const settings = props.doc.surfaces[s.id];
    return settings ? [{ ...s, ...settings }] : [];
  }),
);
const allSurfacesVisible = computed(() => surfaces.value.length > 0 && surfaces.value.every((s) => s.visible));
const someSurfacesVisible = computed(() => surfaces.value.some((s) => s.visible));

/** Shows every surface, or hides them all if all are already shown. */
function toggleAllSurfaces(): void {
  const visible = !allSurfacesVisible.value;
  props.actions.set(['surfaces'], Object.fromEntries(surfaces.value.map((s) => [s.id, { visible, opacity: s.opacity }])));
}

const remoteRows = computed<RemoteRow[]>(() =>
  props.sources.flatMap((source) => {
    const settings = props.doc.remote[source.id];
    const runtime = props.status.remote[source.id];
    if (!settings || !runtime) return [];
    return [
      {
        id: source.id,
        label: source.label,
        attribution: source.attribution,
        settingsSchema: source.settingsSchema,
        livePlanning: source.livePlanning,
        visible: settings.visible,
        showOutline: settings.outline,
        pointSize: settings.pointSize,
        opacity: settings.opacity,
        colormap: settings.colormap,
        state: runtime.state,
        legend: runtime.legend,
      },
    ];
  }),
);

/** A blank or wrong-typed input becomes the field's default, as the remote controller would make it. */
function setRemoteSetting(row: RemoteRow, key: string, value: unknown): void {
  const field = row.settingsSchema.find((f) => f.key === key);
  if (field) set(['remote', row.id, 'settings', key], coerceSetting(field, value));
}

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
  <aside class="panel">
    <header class="panel-header">
      <label class="all-surfaces">
        <input
          type="checkbox"
          :checked="allSurfacesVisible"
          :indeterminate="someSurfacesVisible && !allSurfacesVisible"
          title="Show or hide all surfaces"
          @change="toggleAllSurfaces"
        />
        <h2>Surfaces</h2>
      </label>
      <button type="button" class="link" @click="panelOpen = !panelOpen">
        {{ panelOpen ? 'Hide' : 'Show' }}
      </button>
    </header>
    <p v-if="status.datumWarning" class="datum-warning">{{ status.datumWarning }}</p>
    <details v-if="skippedFiles.length" class="datum-warning">
      <summary>{{ skippedFiles.length }} file(s) skipped (not ZMAP)</summary>
      <ul>
        <li v-for="s in skippedFiles" :key="s.name">{{ s.name }}: {{ s.error }}</li>
      </ul>
    </details>
    <p v-if="status.ignoredIds.length" class="datum-warning">
      The view names {{ status.ignoredIds.length }} layer(s) this dataset does not have: {{ status.ignoredIds.join(', ') }}
    </p>
    <button v-if="!embedded" type="button" class="reset" @click="actions.browse()">Load folder…</button>
    <template v-if="panelOpen">
      <ul class="layers">
        <li v-for="s in surfaces" :key="s.id" class="layer-row">
          <label class="layer-toggle">
            <input type="checkbox" :checked="s.visible" @change="set(['surfaces', s.id, 'visible'], input($event).checked)" />
            <span class="swatch" :style="{ background: s.color }"></span>
            <span class="layer-label">{{ s.label }}</span>
          </label>
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            :value="s.opacity"
            :disabled="!s.visible"
            :title="`Opacity ${Math.round(s.opacity * 100)}%`"
            @input="set(['surfaces', s.id, 'opacity'], input($event).valueAsNumber)"
          />
        </li>
      </ul>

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
        <select :value="themeChoice" @change="emit('update:themeChoice', ($event.target as HTMLSelectElement).value as ThemeChoice)">
          <option value="auto">Same as system</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </label>

      <div class="view-file">
        <button type="button" title="Download this view as a JSON file" @click="actions.saveView()">Save view</button>
        <button type="button" title="Open a saved view (JSON, up to 1 MB)" @click="viewPicker?.click()">Open view…</button>
        <button v-if="!embedded" type="button" title="Copy a link that opens this view" @click="copyLink">
          {{ linkCopied ? 'Copied' : 'Copy view link' }}
        </button>
        <input ref="viewPicker" type="file" accept=".json,application/json" hidden @change="pickView" />
      </div>
      <p v-if="viewMessage" class="view-message" role="alert">{{ viewMessage }}</p>

      <BoundaryControls
        v-if="status.boundaries"
        :settings="doc.boundaries"
        :runtime="status.boundaries"
        @set="set"
      />

      <section v-if="remoteRows.length" class="remote">
        <h2>Remote layers</h2>
        <ul class="layers">
          <RemoteLayerRow
            v-for="row in remoteRows"
            :key="row.id"
            :row="row"
            @visible="set(['remote', row.id, 'visible'], $event)"
            @fetch="actions.fetchRemote(row.id)"
            @check="actions.checkRemote(row.id)"
            @cancel="actions.cancelRemote(row.id)"
            @setting="(key, value) => setRemoteSetting(row, key, value)"
            @point-size="set(['remote', row.id, 'pointSize'], $event)"
            @opacity="set(['remote', row.id, 'opacity'], $event)"
            @colormap="set(['remote', row.id, 'colormap'], $event)"
            @outline="set(['remote', row.id, 'outline'], $event)"
          />
        </ul>
      </section>
    </template>
  </aside>
</template>

<style scoped>
.panel {
  position: absolute;
  top: 0.75rem;
  left: 0.75rem;
  width: 17rem;
  max-height: calc(100% - 1.5rem);
  overflow-y: auto;
  padding: 0.6rem 0.8rem;
  border-radius: 6px;
  background: var(--zv-panel-bg);
  font-size: 0.85rem;
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}

.panel-header {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
}

.panel-header h2,
.remote h2 {
  margin: 0;
  font-size: 0.95rem;
}

button.link {
  background: none;
  border: none;
  color: var(--zv-link);
  cursor: pointer;
  padding: 0;
  font: inherit;
}

.datum-warning {
  margin: 0;
  color: var(--zv-warn);
}

.layers {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.layer-row {
  display: grid;
  grid-template-columns: 1fr 5rem;
  align-items: center;
  gap: 0.4rem;
}

.layer-row input[type='range'] {
  width: 100%;
}

.layer-toggle {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  cursor: pointer;
  min-width: 0;
}

.layer-label {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.swatch {
  flex: none;
  width: 0.8rem;
  height: 0.8rem;
  border-radius: 2px;
  border: 1px solid var(--zv-swatch-border);
}

.remote {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  border-top: 1px solid var(--zv-rule);
  padding-top: 0.5rem;
}

.shared-scale {
  font-size: 0.8rem;
}

.all-surfaces {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  cursor: pointer;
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

code {
  font-family: ui-monospace, monospace;
}
</style>
