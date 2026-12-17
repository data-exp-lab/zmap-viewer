<script setup lang="ts">
import { ref } from 'vue';
import type { SkippedFile } from '../data/autoLayout';
import type { Change, ViewerDocument } from '../model/document';
import type { RemoteSource } from '../remote/types';
import type { EngineStatus } from '../scene/engine';
import LayerList from './LayerList.vue';
import LayerProperties from './LayerProperties.vue';
import SceneProperties from './SceneProperties.vue';
import type { ThemeChoice } from '../theme';

/** What the panel can ask for besides document changes. */
export interface PanelActions {
  set(path: string[], value: unknown): void;
  /** Several changes as one. */
  apply(changes: Change[]): void;
  resetCamera(): void;
  fetchRemote(id: string): void;
  checkRemote(id: string): void;
  cancelRemote(id: string): void;
  /** Removes a layer added at run time. */
  removeLayer(id: string): void;
  browse(): void;
  saveView(saveAs?: boolean): void;
  openView(file: File): void;
  /** Opens a view with the app's own dialog (the desktop app's scenes) instead of the file picker. */
  chooseView?(): void;
  copyViewLink(): Promise<void>;
  /** Opens the log view of the selected holes. */
  showLogs(): void;
  /** Moves the camera to frame these layers. */
  frameLayers(ids: string[]): void;
}

defineProps<{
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
</script>

<template>
  <aside class="panel">
    <header class="panel-header">
      <h2>Layers</h2>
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
    <template v-if="panelOpen">
      <LayerList :doc="doc" :status="status" @apply="actions.apply" />
      <button v-if="!embedded" type="button" class="reset" @click="actions.browse()">Load folder…</button>
      <div class="divider"></div>
      <LayerProperties v-if="doc.selectedLayers.length" :doc="doc" :status="status" :sources="sources" :actions="actions" />
      <SceneProperties
        v-else
        :doc="doc"
        :status="status"
        :view-message="viewMessage"
        :actions="actions"
        :embedded="embedded"
        :theme-choice="themeChoice ?? null"
        :python-open="pythonOpen ?? null"
        @update:theme-choice="emit('update:themeChoice', $event)"
        @update:python-open="emit('update:pythonOpen', $event)"
      />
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

.panel-header h2 {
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

button.reset {
  align-self: flex-start;
}

.datum-warning {
  margin: 0;
  color: var(--zv-warn);
}

.divider {
  border-top: 1px solid var(--zv-rule);
}
</style>
