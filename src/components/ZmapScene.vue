<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Component } from 'vue';
import type { DataSource } from '../data/droppedFiles';
import { DocumentError, type ViewerDocument } from '../model/document';
import { DocumentStore } from '../model/store';
import { readViewFile, serializeView, viewHash } from '../model/viewFile';
import type { RemoteSource } from '../remote/types';
import { SceneEngine, type EngineStatus } from '../scene/engine';
import type { ThemeChoice } from '../theme';
import '../theme.css';
import { useTheme } from './useTheme';
import { ShareHost, type PeerView, type ViewSource } from '../sync/session';
import { joinHash, newRoomKey } from '../sync/transport';
import ShareControls from './ShareControls.vue';
import ViewerPanel, { type PanelActions } from './ViewerPanel.vue';

const props = withDefaults(
  defineProps<{
    source?: DataSource;
    initialView?: ViewerDocument;
    /** A store owned elsewhere, such as by a notebook widget; by default the scene makes its own. */
    store?: DocumentStore;
    /** Show the control panel. */
    panel?: boolean;
    /** Offer sharing viewpoints. */
    share?: boolean;
    /** Inside another app, such as a notebook (see ViewerPanel). */
    embedded?: boolean;
    /** Remote layers offered; each needs the dataset's coordinate system. */
    sources: RemoteSource<object>[];
    /** Light or dark; "auto" follows the host page (a notebook's theme) and then the system. */
    themeChoice?: ThemeChoice;
    /** Offer the choice in the panel. */
    themeControl?: boolean;
    /**
     * The Python panel (PythonPanel.vue) to offer, passed in by the host so that hosts without it
     * (the notebook widget) do not bundle it.
     */
    python?: Component | null;
    /** The dataset's name, for a downloaded Python script. */
    datasetName?: string;
  }>(),
  { panel: true, share: true, embedded: false, themeChoice: 'auto', themeControl: false, python: null, datasetName: 'dataset' },
);
const emit = defineEmits<{
  browse: [];
  status: [status: EngineStatus];
  engine: [engine: SceneEngine];
  'update:themeChoice': [choice: ThemeChoice];
}>();
const theme = useTheme(() => props.themeChoice);
const pythonOpen = ref(false);
/** Python acts on whichever engine is current, and stays loaded when the dataset changes. */
const currentEngine = () => engine;

/** Changes made from this panel. */
const UI = 'ui';

const container = ref<HTMLDivElement | null>(null);
const store = props.store ?? new DocumentStore();
const doc = shallowRef(store.doc);
const unsubscribeDoc = store.subscribe((d) => {
  doc.value = d;
});
const status = shallowRef<EngineStatus | null>(null);
const viewMessage = ref('');
let engine: SceneEngine | null = null;

const shareLink = ref<string | null>(null);
const sharePeers = ref<PeerView[]>([]);
const shareActive = ref<ViewSource>('self');
let shareHost: ShareHost | null = null;
/** Bumped by each start or stop, so a start that finishes after a stop is dropped. */
let shareGeneration = 0;

const phase = computed(() => status.value?.phase ?? 'loading');

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const actions: PanelActions = {
  set(path, value) {
    try {
      store.set(path, value, UI);
    } catch (err) {
      if (!(err instanceof DocumentError)) throw err;
      console.warn(err);
    }
  },
  resetCamera() {
    shareHost?.userInteracted();
    engine?.resetCamera();
  },
  fetchRemote: (id) => engine?.fetchRemote(id),
  checkRemote: (id) => engine?.checkRemote(id),
  cancelRemote: (id) => engine?.cancelRemote(id),
  browse: () => emit('browse'),
  saveView() {
    if (!engine) return;
    viewMessage.value = '';
    try {
      const blob = new Blob([serializeView(engine.snapshot())], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'view.json';
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (err) {
      viewMessage.value = message(err);
    }
  },
  async openView(file) {
    viewMessage.value = '';
    try {
      const view = await readViewFile(file);
      shareHost?.userInteracted();
      engine?.openView(view, 'view');
    } catch (err) {
      viewMessage.value = `Could not open ${file.name}: ${message(err)}`;
    }
  },
  async copyViewLink() {
    if (!engine) return;
    viewMessage.value = '';
    try {
      const hash = await viewHash(engine.snapshot());
      await navigator.clipboard.writeText(`${location.origin}${location.pathname}${hash}`);
    } catch (err) {
      viewMessage.value = message(err);
    }
  },
};

function publishInfo(s: EngineStatus): void {
  if (!shareHost || s.phase !== 'ready' || !s.extent) return;
  shareHost.setInfo({ surfaces: s.surfaces, legend: s.legend.range, extent: s.extent });
}

async function startSharing(): Promise<void> {
  if (shareHost || !engine) return;
  const generation = ++shareGeneration;
  // Loaded on demand, so a viewer that never shares never contacts the signalling relays.
  const { trysteroTransport } = await import('../sync/trysteroTransport');
  if (generation !== shareGeneration || !engine) return;
  const key = newRoomKey();
  shareHost = new ShareHost(trysteroTransport(key), {
    store,
    camera: engine.camera,
    onPeers: (peers) => {
      sharePeers.value = peers;
    },
    onActive: (active) => {
      shareActive.value = active;
    },
  });
  publishInfo(engine.status);
  shareLink.value = `${location.origin}${location.pathname}${joinHash(key)}`;
}

function selectView(source: ViewSource): void {
  shareHost?.select(source);
}

function stopSharing(): void {
  shareGeneration++;
  shareHost?.close();
  shareHost = null;
  shareLink.value = null;
  sharePeers.value = [];
  shareActive.value = 'self';
}

onMounted(() => {
  if (!container.value) return;
  engine = new SceneEngine(container.value, {
    store,
    baseUrl: props.source?.baseUrl,
    fetch: props.source?.fetch,
    initialView: props.initialView,
    sources: props.sources,
    theme: theme.value,
  });
  status.value = engine.status;
  engine.onStatus((s) => {
    status.value = s;
    publishInfo(s);
    emit('status', s);
  });
  engine.onUserInteraction(() => shareHost?.userInteracted());
  emit('engine', engine);
  void engine.load();
});

watch(theme, (t) => engine?.setTheme(t));

onBeforeUnmount(() => {
  stopSharing();
  unsubscribeDoc();
  engine?.dispose();
  engine = null;
});
</script>

<template>
  <div class="zmap-scene" :data-theme="theme">
    <div ref="container" class="viewport"></div>
    <ViewerPanel
      v-if="panel && phase === 'ready' && status"
      :doc="doc"
      :status="status"
      :sources="sources"
      :skipped-files="source?.skipped ?? []"
      :view-message="viewMessage"
      :actions="actions"
      :embedded="embedded"
      :theme-choice="themeControl ? themeChoice : null"
      :python-open="python ? pythonOpen : null"
      @update:theme-choice="emit('update:themeChoice', $event)"
      @update:python-open="pythonOpen = $event"
    />
    <component
      :is="python"
      v-if="python && pythonOpen && phase === 'ready'"
      :engine="currentEngine"
      :theme="theme"
      :dataset="datasetName"
      @close="pythonOpen = false"
    />
    <ShareControls
      v-if="share && phase === 'ready'"
      :link="shareLink"
      :peers="sharePeers"
      :active="shareActive"
      @start="startSharing"
      @stop="stopSharing"
      @select="selectView"
    />
    <div v-if="phase === 'loading'" class="overlay">Loading surfaces…</div>
    <div v-else-if="phase === 'missing'" class="overlay">
      Drop a dataset folder here, or
      <button type="button" class="reset" @click="emit('browse')">Browse…</button>
    </div>
    <div v-else-if="phase === 'error'" class="overlay error">Failed to load scene: {{ status?.error }}</div>
  </div>
</template>

<style scoped>
.zmap-scene {
  position: relative;
  width: 100%;
  height: 100%;
}

.viewport {
  position: absolute;
  inset: 0;
}

.overlay {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  padding: 0.75rem 1.25rem;
  border-radius: 6px;
  background: var(--zv-overlay-bg);
  pointer-events: none;
}

.overlay.error {
  color: var(--zv-error);
}
</style>
