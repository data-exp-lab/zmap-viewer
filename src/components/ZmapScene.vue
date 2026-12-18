<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Component } from 'vue';
import { viewerUrl } from '../viewerUrl';
import { desktop } from '../desktop';
import type { DataSource } from '../data/droppedFiles';
import { DocumentError, type ViewerDocument } from '../model/document';
import { DocumentStore } from '../model/store';
import { readViewFile, serializeView, viewHash } from '../model/viewFile';
import type { RemoteSource } from '../remote/types';
import { SceneEngine, type EngineStatus, type NavigationMode } from '../scene/engine';
import NavControls from './NavControls.vue';
import type { ThemeChoice } from '../theme';
import '../theme.css';
import { useTheme } from './useTheme';
import { ShareHost, type PeerView, type ViewSource } from '../sync/session';
import { joinHash, newRoomKey } from '../sync/transport';
import ViewerPanel, { type PanelActions } from './ViewerPanel.vue';
import type { Hole, HoleSet } from '../data/holes';
import type { LogHole } from '../analysis/logs';

// Loads Vega only when the logs are first opened.
const HoleLogs = defineAsyncComponent(() => import('./HoleLogs.vue'));

/** Shared viewpoints are compiled in only with `VITE_SHARING=1`; otherwise their code is left out. */
const SHARING = import.meta.env.VITE_SHARING === '1';
const ShareControls = SHARING ? defineAsyncComponent(() => import('./ShareControls.vue')) : null;

const props = withDefaults(
  defineProps<{
    source?: DataSource;
    initialView?: ViewerDocument;
    /** A store owned elsewhere, such as by a notebook widget; by default the scene makes its own. */
    store?: DocumentStore;
    /** Show the control panel. */
    panel?: boolean;
    /** Offer sharing viewpoints (only in builds with sharing). */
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
const engineRef = shallowRef<SceneEngine | null>(null);

const NAVIGATION_KEY = 'zmap-viewer:navigation';
const navigation = ref<NavigationMode>(localStorage.getItem(NAVIGATION_KEY) === 'trackball' ? 'trackball' : 'map');
watch(navigation, (mode) => {
  localStorage.setItem(NAVIGATION_KEY, mode);
  engine?.setNavigation(mode);
});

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
const logsOpen = ref(false);
const holesOf = (ids?: readonly string[]): LogHole[] => engine?.holes(ids) ?? [];
const demGround = (set: HoleSet): Promise<Map<Hole, number>> => engine?.demGround(set) ?? Promise.reject(new Error('no scene'));
/**
 * A click (not a drag) on a hole picks it; Ctrl/Cmd-click adds it or takes it out. A double click
 * on a hole frames it. Clicks elsewhere leave the selection alone: they are how views are turned.
 */
let down: { x: number; y: number } | null = null;
function viewportPoint(e: MouseEvent): { x: number; y: number } {
  const rect = container.value!.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}
function onPointerDown(e: PointerEvent): void {
  down = e.button === 0 ? viewportPoint(e) : null;
}
function onPointerUp(e: PointerEvent): void {
  const start = down;
  down = null;
  if (!start || !engine || e.button !== 0) return;
  const p = viewportPoint(e);
  if (Math.hypot(p.x - start.x, p.y - start.y) > 4) return;
  const id = engine.pickHole(p.x, p.y);
  if (!id) return;
  const sel = doc.value.selectedLayers;
  const toggle = e.ctrlKey || e.metaKey;
  actions.set(['selectedLayers'], toggle ? (sel.includes(id) ? sel.filter((s) => s !== id) : [...sel, id]) : [id]);
}
function onDoubleClick(e: MouseEvent): void {
  if (!engine) return;
  const p = viewportPoint(e);
  const id = engine.pickHole(p.x, p.y);
  if (id) engine.frameLayers([id]);
}

/** The logs close when no hole is selected. */
const showLogs = computed(() => logsOpen.value && status.value !== null && holesOf(doc.value.selectedLayers).length > 0);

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
  apply(changes) {
    try {
      store.apply(changes, UI);
    } catch (err) {
      if (!(err instanceof DocumentError)) throw err;
      console.warn(err);
    }
  },
  removeLayer: (id) => engine?.removeLayer(id),
  showLogs() {
    logsOpen.value = true;
  },
  frameLayers: (ids) => engine?.frameLayers(ids),
  resetCamera() {
    shareHost?.userInteracted();
    engine?.resetCamera();
  },
  fetchRemote: (id) => engine?.fetchRemote(id),
  checkRemote: (id) => engine?.checkRemote(id),
  cancelRemote: (id) => engine?.cancelRemote(id),
  browse: () => emit('browse'),
  saveView(saveAs = false) {
    if (!engine) return;
    viewMessage.value = '';
    if (desktop) {
      void saveScene(saveAs);
      return;
    }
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
  chooseView: desktop ? () => void desktop?.openScene() : undefined,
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
      await navigator.clipboard.writeText(`${viewerUrl()}${hash}`);
    } catch (err) {
      viewMessage.value = message(err);
    }
  },
};

/** The view as last opened or saved in the desktop app, to tell whether there are unsaved changes. */
let savedView: string | null = null;
let editedTimer: ReturnType<typeof setTimeout> | undefined;
const currentView = (): string | null => (engine ? serializeView(engine.snapshot()) : null);

async function saveScene(saveAs: boolean): Promise<void> {
  if (!desktop || !engine) return;
  try {
    const view = serializeView(engine.snapshot());
    const name = await desktop.saveScene(view, saveAs);
    if (name !== null) {
      savedView = view;
      viewMessage.value = `Saved ${name}`;
    }
  } catch (err) {
    viewMessage.value = message(err);
  }
}

/** Camera moves change the document too, so this is debounced. */
function trackEdits(): void {
  if (!desktop || savedView === null) return;
  clearTimeout(editedTimer);
  editedTimer = setTimeout(() => desktop?.setEdited(currentView() !== savedView), 300);
}
const unsubscribeEdits = store.subscribe(trackEdits);
const unsubscribeSave = desktop?.onSaveRequest((saveAs) => actions.saveView(saveAs));

function publishInfo(s: EngineStatus): void {
  if (!shareHost || s.phase !== 'ready' || !s.extent) return;
  const surfaces = s.layers.filter((l) => l.kind === 'surface').map(({ id, label, color }) => ({ id, label, color: color ?? '#9a9a9a' }));
  shareHost.setInfo({ surfaces, legend: s.legend.range, extent: s.extent });
}

async function startSharing(): Promise<void> {
  if (!SHARING || shareHost || !engine) return;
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
  shareLink.value = `${viewerUrl()}${joinHash(key)}`;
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
    navigation: navigation.value,
  });
  engineRef.value = engine;
  status.value = engine.status;
  engine.onStatus((s) => {
    status.value = s;
    publishInfo(s);
    emit('status', s);
    if (desktop && s.phase === 'ready' && savedView === null) savedView = currentView();
  });
  engine.onUserInteraction(() => shareHost?.userInteracted());
  emit('engine', engine);
  void engine.load();
});

watch(theme, (t) => engine?.setTheme(t));

onBeforeUnmount(() => {
  stopSharing();
  unsubscribeDoc();
  unsubscribeEdits();
  unsubscribeSave?.();
  clearTimeout(editedTimer);
  engine?.dispose();
  engine = null;
  engineRef.value = null;
});
</script>

<template>
  <div class="zmap-scene" :data-theme="theme">
    <div ref="container" class="viewport" @pointerdown="onPointerDown" @pointerup="onPointerUp" @dblclick="onDoubleClick"></div>
    <NavControls v-if="phase === 'ready'" v-model:mode="navigation" :engine="engineRef" :status="status" />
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
    <HoleLogs
      v-if="showLogs && status"
      :doc="doc"
      :status="status"
      :holes="holesOf"
      :dem-ground="demGround"
      @apply="actions.apply"
      @frame="actions.frameLayers"
      @close="logsOpen = false"
    />
    <component
      :is="ShareControls"
      v-if="ShareControls && share && phase === 'ready'"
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
