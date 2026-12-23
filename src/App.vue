<script setup lang="ts">
import { defineAsyncComponent, ref, shallowRef, watch, watchEffect } from 'vue';
import { useTheme } from './components/useTheme';
import { isThemeChoice, type ThemeChoice } from './theme';
import './theme.css';
import ZmapScene from './components/ZmapScene.vue';
import { hasViewHash, parseView, parseViewHash } from './model/viewFile';
import { desktop } from './desktop';
import type { ViewerDocument } from './model/document';
import { parseJoinHash } from './sync/transport';
import {
  datasetFilesFromMap,
  droppedFetch,
  DROPPED_BASE_URL,
  filesFromDrop,
  filesFromInput,
  type DataSource,
} from './data/droppedFiles';
import { resolveDatasetLayout } from './data/resolveDataset';
import { remoteSources } from './remote/sources';
import { pythonPlugin } from './plugins/python';
import { sqlPlugin } from './plugins/sql';
import { assistantPlugin } from './plugins/assistant';
import { ASSISTANT } from './assistant/config';

/** A follower link opens the follower view, which loads no dataset. */
/** Shared viewpoints are compiled in only with `VITE_SHARING=1`; otherwise their code is left out. */
const SHARING = import.meta.env.VITE_SHARING === '1';
const joinKey = SHARING ? parseJoinHash(location.hash) : null;
const THEME_KEY = 'zmap-viewer:theme';
const storedTheme = localStorage.getItem(THEME_KEY);
const themeChoice = ref<ThemeChoice>(isThemeChoice(storedTheme) ? storedTheme : 'auto');
watch(themeChoice, (c) => localStorage.setItem(THEME_KEY, c));
const theme = useTheme(() => themeChoice.value);
watchEffect(() => (document.documentElement.dataset.theme = theme.value));
/** The assistant is compiled in only with `VITE_ASSISTANT=1`; otherwise its code is left out. */
const plugins = ASSISTANT ? [pythonPlugin, sqlPlugin, assistantPlugin] : [pythonPlugin, sqlPlugin];
const FollowerView = SHARING ? defineAsyncComponent(() => import('./components/FollowerView.vue')) : null;

const source = ref<DataSource | undefined>(undefined);
const sceneKey = ref(0);
const scene = ref<{ openFiles(files: readonly File[]): Promise<void> } | null>(null);
const datasetName = ref('the default dataset');
const message = ref('');
const dragging = ref(false);
const picker = ref<HTMLInputElement | null>(null);
let dragDepth = 0;

/**
 * A view link (`#view=`), or in the desktop app the scene just opened, is decoded before the scene
 * mounts, and applies to the first dataset only.
 */
const initialView = shallowRef<ViewerDocument | undefined>(undefined);
const viewPending = ref(!joinKey && (desktop !== undefined || hasViewHash(location.hash)));
if (viewPending.value) {
  (desktop ? desktop.takeSceneView().then((text) => (text === null ? undefined : parseView(text))) : parseViewHash(location.hash))
    .then((view) => {
      initialView.value = view;
    })
    .catch((err: unknown) => {
      console.error(err);
      message.value = `Could not open the view link: ${err instanceof Error ? err.message : String(err)}`;
    })
    .finally(() => {
      viewPending.value = false;
    });
}

async function load(getFiles: () => Promise<Map<string, File>>, rootName: string): Promise<void> {
  datasetName.value = rootName;
  message.value = '';
  try {
    const files = await getFiles();
    const { layout, skipped } = await resolveDatasetLayout(datasetFilesFromMap(files, rootName), { largeMeshes: true });
    source.value = { baseUrl: DROPPED_BASE_URL, fetch: droppedFetch(files, layout), skipped };
    initialView.value = undefined;
    sceneKey.value++;
  } catch (err) {
    console.error(err);
    message.value = err instanceof Error ? err.message : String(err);
  }
}

const hasFiles = (e: DragEvent): boolean => e.dataTransfer?.types.includes('Files') ?? false;

function onDragEnter(e: DragEvent): void {
  if (!hasFiles(e)) return;
  dragDepth++;
  dragging.value = true;
}

function onDragLeave(): void {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dragging.value = false;
}

function onDrop(e: DragEvent): void {
  dragDepth = 0;
  dragging.value = false;
  if (!e.dataTransfer) return;
  // Entries must be taken before any await: the DataTransfer is cleared after the handler returns.
  const items = Array.from(e.dataTransfer.items);
  // Files rather than a folder are added to the scene (#101).
  const entries = items.filter((i) => i.kind === 'file').map((i) => i.webkitGetAsEntry());
  if (scene.value && entries.length > 0 && entries.every((x) => x?.isFile)) {
    const files = items.map((i) => i.getAsFile()).filter((f): f is File => f !== null);
    void scene.value.openFiles(files);
    return;
  }
  if (desktop) {
    // The app opens the folder itself, so it is remembered and served like one opened from the menu.
    const file = items.length === 1 ? items[0].getAsFile() : null;
    const notFolder = (): void => {
      message.value = 'Drop a dataset folder, or use File → Open Dataset Folder.';
    };
    if (file) void desktop.openDroppedFolder(file).then((ok) => ok || notFolder(), notFolder);
    else notFolder();
    return;
  }
  void load(() => filesFromDrop(items), 'dropped folder');
}

function browse(): void {
  if (desktop) void desktop.openDatasetFolder();
  else picker.value?.click();
}

function onPick(e: Event): void {
  const input = e.target as HTMLInputElement;
  const list = Array.from(input.files ?? []);
  input.value = '';
  if (list.length === 0) return;
  void load(async () => filesFromInput(list), list[0].webkitRelativePath.split('/')[0] || 'folder');
}
</script>

<template>
  <component :is="FollowerView" v-if="FollowerView && joinKey" :room-key="joinKey" :theme-choice="themeChoice" />
  <main
    v-else
    class="app"
    @dragenter.prevent="onDragEnter"
    @dragover.prevent
    @dragleave.prevent="onDragLeave"
    @drop.prevent="onDrop"
  >
    <ZmapScene
      v-if="!viewPending"
      ref="scene"
      :key="sceneKey"
      :source="source"
      :initial-view="initialView"
      :sources="remoteSources"
      v-model:theme-choice="themeChoice"
      theme-control
      :plugins="plugins"
      :dataset-name="datasetName"
      @browse="browse"
    />
    <input ref="picker" type="file" webkitdirectory hidden @change="onPick" />
    <div v-if="dragging" class="drop-overlay">Drop a dataset folder to load it, or files to add them</div>
    <div v-if="message" class="load-message" role="alert">
      {{ message }}
      <button type="button" @click="message = ''">Dismiss</button>
    </div>
  </main>
</template>

<style scoped>
.app {
  width: 100vw;
  height: 100vh;
}
.drop-overlay {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(40, 80, 140, 0.55);
  border: 3px dashed #cfe0ff;
  color: #fff;
  font-size: 1.4rem;
  pointer-events: none;
  z-index: 20;
}
.load-message {
  position: fixed;
  left: 50%;
  bottom: 1.5rem;
  transform: translateX(-50%);
  max-width: 60vw;
  white-space: pre-wrap;
  padding: 0.75rem 1rem;
  border-radius: 6px;
  background: rgba(120, 30, 30, 0.92);
  color: #fff;
  z-index: 21;
}
</style>
