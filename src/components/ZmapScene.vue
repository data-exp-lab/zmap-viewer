<script setup lang="ts">
import { openFiles } from '../data/openFiles';
import { StackRunner } from '../modifiers/stackRunner';
import { rerunOnChange, type RerunSources } from '../modifiers/settle';
import { pickedChart } from './chartSelection';
import { pinnedId } from '../charts/types';
import { fromArrow } from '@data-exp-lab/tables';
import { ModifierRunner } from '../modifiers/runner';
import { layerTables } from '../data/layerTables';
import { sharedDatabase } from '../sql/shared';
import { computed, defineAsyncComponent, KeepAlive, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { viewerUrl } from '../viewerUrl';
import { desktop } from '../desktop';
import type { DataSource } from '../data/droppedFiles';
import { DocumentError, type ViewerDocument } from '../model/document';
import { DocumentStore } from '../model/store';
import { readViewFile, serializeView, viewHash } from '../model/viewFile';
import type { RemoteSource } from '@data-exp-lab/remote';
import { SceneEngine, type EngineStatus } from '../scene/engine';
import { clickTarget } from '../scene/clickPick';
import NavControls from './NavControls.vue';
import Minimap from './Minimap.vue';
import SceneLabels from './SceneLabels.vue';
import MeasureCard from './MeasureCard.vue';
import { withPoint } from '../model/measurement';
import AppToolbar from './AppToolbar.vue';
import Icon from './Icon.vue';
import SettingsDialog from './SettingsDialog.vue';
import type { ThemeChoice } from '../theme';
import '../theme.css';
import { useTheme } from './useTheme';
import { ShareHost, type PeerView, type ViewSource } from '../sync/session';
import { joinHash, newRoomKey } from '../sync/transport';
import { BUILTIN_PLUGINS } from '../plugins/builtin';
import { PluginRegistry } from '../plugins/registry';
import { tinykeys } from 'tinykeys';
import { defaultBindings, hasCommandModifier, isMac, parseTrigger, resolveBindings, setBinding, triggerLabel, triggersFor, type Trigger } from '../commands/bindings';
import { onDeviceButton } from '../commands/deviceButtons';
import CommandPalette from './CommandPalette.vue';
import InputPrompt from './InputPrompt.vue';
import CodeConsentPrompt from './CodeConsentPrompt.vue';
import { codeConsent, type WaitingCode } from '../python/consent';
import type { CommandService, PanelActions, PromptOptions, PanelContribution, ViewerContext, ViewerPlugin } from '../plugins/types';
import {
  DOCK_HEIGHT_RANGE,
  loadPreferences,
  savePreferences,
  SIDE_WIDTH_RANGE,
  startingDocument,
  type Preferences,
} from '../settings';
import { downloadText } from './download';

/** Shared viewpoints are compiled in only with `VITE_SHARING=1`; otherwise their code is left out. */
const SHARING = import.meta.env.VITE_SHARING === '1';
const ShareControls = SHARING ? defineAsyncComponent(() => import('./ShareControls.vue')) : null;

const props = withDefaults(
  defineProps<{
    source?: DataSource;
    initialView?: ViewerDocument;
    /** A store owned elsewhere, such as by a notebook widget; by default the scene makes its own. */
    store?: DocumentStore;
    /** Show the toolbar, the panels and the dock; without them, only the scene and its navigation. */
    panel?: boolean;
    /** Offer sharing viewpoints (only in builds with sharing). */
    share?: boolean;
    /** Inside another app, such as a notebook: no folder loading and no links to this page. */
    embedded?: boolean;
    /** Remote layers offered; each needs the dataset's coordinate system. */
    sources: RemoteSource<object>[];
    /** Light or dark; "auto" follows the host page (a notebook's theme) and then the system. */
    themeChoice?: ThemeChoice;
    /** Offer the choice in the settings. */
    themeControl?: boolean;
    /**
     * Plugins besides the built-in ones, passed in by the host so that hosts without one (the
     * notebook widget has no Python plugin) do not bundle it.
     */
    plugins?: ViewerPlugin[];
    /** The dataset's name, shown in the toolbar and named in downloaded scripts. */
    datasetName?: string;
  }>(),
  { panel: true, share: true, embedded: false, themeChoice: 'auto', themeControl: false, plugins: () => [], datasetName: 'dataset' },
);
const emit = defineEmits<{
  browse: [];
  status: [status: EngineStatus];
  engine: [engine: SceneEngine];
  'update:themeChoice': [choice: ThemeChoice];
}>();
const theme = useTheme(() => props.themeChoice);
const engineRef = shallowRef<SceneEngine | null>(null);

const preferences = ref<Preferences>(loadPreferences());
watch(preferences, (p) => savePreferences(p), { deep: true });
function setPreference<K extends keyof Preferences>(key: K, value: Preferences[K]): void {
  preferences.value = { ...preferences.value, [key]: value };
}
watch(
  () => preferences.value.navigation,
  (mode) => engine?.setNavigation(mode),
);
watch(
  () => preferences.value.moveSpeed,
  (f) => engine?.setMoveSpeed(f),
);

/** Changes made from this panel. */
const UI = 'ui';

const container = ref<HTMLDivElement | null>(null);
const store = props.store ?? new DocumentStore();
// Before the scene loads, so code in a view link is held like code in an opened view.
const unsubscribeConsent = store.subscribe((doc, prev, _changes, origin) => codeConsent.note(doc, prev, origin));
const waitingCode = shallowRef<readonly WaitingCode[]>(codeConsent.waiting());
const unwatchConsent = codeConsent.subscribe((w) => (waitingCode.value = w));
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
/**
 * A click (not a drag) on a hole picks it; Ctrl/Cmd-click adds it or takes it out. A double click
 * on a hole frames it. A click on a point (within a few pixels) or on a mesh shows its row in a
 * card. Clicks elsewhere leave the selection alone: they are how views are turned.
 */
let down: { x: number; y: number } | null = null;
function viewportPoint(e: MouseEvent): { x: number; y: number } {
  const rect = container.value!.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}
function onPointerDown(e: PointerEvent): void {
  down = e.button === 0 ? viewportPoint(e) : null;
}
/** Counts clicks, so that a slow pick does not answer for an earlier one. */
let clicks = 0;
async function onPointerUp(e: PointerEvent): Promise<void> {
  const start = down;
  down = null;
  if (!start || !engine || e.button !== 0) return;
  const p = viewportPoint(e);
  if (Math.hypot(p.x - start.x, p.y - start.y) > 4) return;
  if (engine.status.measure.active) {
    pointInfo.value = null;
    const click = ++clicks;
    const hit = await engine.measurePointAt(p.x, p.y);
    if (hit && click === clicks && engine?.status.measure.active) actions.set(['measurement'], withPoint(doc.value.measurement, hit.at, hit.on));
    return;
  }
  const toggle = e.ctrlKey || e.metaKey;
  const click = ++clicks;
  const target = await clickTarget(engine, p.x, p.y);
  if (click !== clicks || !engine) return;
  if (target?.kind === 'hole') {
    pointInfo.value = null;
    const sel = doc.value.selectedLayers;
    const { id } = target;
    actions.set(['selectedLayers'], toggle ? (sel.includes(id) ? sel.filter((s) => s !== id) : [...sel, id]) : [id]);
    return;
  }
  const record =
    target?.kind === 'point' ? engine.pointRecord(target.layer, target.index) : target ? engine.featureRecord(target.layer, target.row) : null;
  if (!target || !record) {
    pointInfo.value = null;
    return;
  }
  const mesh = target.kind === 'mesh' ? { layer: target.layer, row: target.row } : null;
  engine.selectFeature(mesh);
  const label = engine.status.layers.find((l) => l.id === target.layer)?.label ?? target.layer;
  const format = (v: number | string | null): string => (v === null ? '—' : typeof v === 'number' ? String(Number(v.toPrecision(7))) : v);
  pointInfo.value = { label, at: p, mesh, record: Object.entries(record).map(([k, v]) => [k, format(v)]) };
}
/** A point or mesh feature clicked on: its layer and what is known of it, shown in a card at the click. */
const pointInfo = ref<{ label: string; at: { x: number; y: number }; mesh: { layer: string; row: number } | null; record: [string, string][] } | null>(null);
// The highlight goes with the card, and the card when the feature is hidden or goes away.
watch(pointInfo, (info) => {
  if (!info?.mesh) engine?.selectFeature(null);
});
const picked = computed(() => (pointInfo.value?.mesh ? (status.value?.picked ?? null) : null));
watch(
  () => status.value?.picked,
  (now) => {
    if (!now && pointInfo.value?.mesh) pointInfo.value = null;
  },
);

function onDoubleClick(e: MouseEvent): void {
  if (!engine) return;
  const p = viewportPoint(e);
  const id = engine.pickHole(p.x, p.y);
  if (id) engine.frameLayers([id]);
}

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
  say: (message: string) => {
    viewMessage.value = message;
  },
  showLogs: () => {
    pickedChart.value = pinnedId('logs');
    workspace.open('charts');
  },
  frameLayers: (ids) => engine?.frameLayers(ids),
  resetCamera() {
    shareHost?.userInteracted();
    engine?.resetCamera();
  },
  fetchRemote: (id) => engine?.fetchRemote(id),
  checkRemote: (id) => engine?.checkRemote(id),
  cancelRemote: (id) => engine?.cancelRemote(id),
  keepFetch(id) {
    try {
      const kept = engine?.keepFetch(id);
      if (kept) store.apply([{ path: ['selectedLayers'], value: [kept] }], UI);
    } catch (err) {
      console.error(err);
    }
  },
  removeFetched: (id) => engine?.removeFetched(id),
  browse: () => emit('browse'),
  saveView(saveAs = false) {
    if (!engine) return;
    viewMessage.value = '';
    if (desktop) {
      void saveScene(saveAs);
      return;
    }
    try {
      downloadText('view.json', serializeView(engine.snapshot()), 'application/json');
    } catch (err) {
      viewMessage.value = message(err);
    }
  },
  pickView() {
    if (desktop) void desktop.openScene();
    else viewPicker.value?.click();
  },
  pickFiles() {
    filesPicker.value?.click();
  },
  async openFiles(files) {
    const e = engine;
    if (!e || e.status.phase !== 'ready') {
      viewMessage.value = 'Open files once the scene has loaded.';
      return;
    }
    const s = e.status;
    const said = await openFiles(files, {
      holeSchemas: registry.value.holeSchemas(),
      taken: new Set([...s.layers.flatMap((l) => [l.id, l.group?.id ?? '']), ...s.tables.map((t) => t.id), ...Object.keys(store.doc.modifiers)]),
      putTable: (id, label, table) => e.putTable(id, label, table),
      putHoles: (id, label, f, schema) => e.putHoleFiles(id, label, f, schema),
      putSurface: (id, label, color, grid) => e.putLayer({ id, label, kind: 'surface', color }, { kind: 'surface', grid }),
      sceneCrs: e.sceneTransform?.definition.prjText ?? null,
    });
    viewMessage.value = said.join(' ');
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
      await navigator.clipboard.writeText(`${viewerUrl()}${hash}`);
      notify('Link copied');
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
      notify(`Saved ${name}`);
    }
  } catch (err) {
    viewMessage.value = message(err);
  }
}

/** Camera moves change the document too, so this is debounced. */
function trackEdits(): void {
  if (!desktop || savedView === null) return;
  clearTimeout(editedTimer);
  clearTimeout(noticeTimer);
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

// Workbench: panels, dock and settings.

defineExpose({ openFiles: (files: readonly File[]) => actions.openFiles(files) });
const viewPicker = ref<HTMLInputElement | null>(null);
const filesPicker = ref<HTMLInputElement | null>(null);
function pickFiles(e: Event): void {
  const input = e.target as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = '';
  if (files.length) void actions.openFiles(files);
}
function pickView(e: Event): void {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) void actions.openView(file);
}

/** A short confirmation in the toolbar ("Link copied"); problems go in `viewMessage`. */
const notice = ref('');
let noticeTimer: ReturnType<typeof setTimeout> | undefined;
function notify(text: string): void {
  notice.value = text;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => (notice.value = ''), 2500);
}
const toolbarMessage = computed(() => viewMessage.value || notice.value);

const registry = computed(() => new PluginRegistry([...BUILTIN_PLUGINS, ...props.plugins], preferences.value.disabledPlugins));
const bottomPanelId = ref<string | null>(null);
const settingsSection = ref<string | null>(null);

const workspace: ViewerContext['workspace'] = {
  open(id) {
    const panel = registry.value.panel(id);
    if (!panel) return;
    if (panel.location === 'side') setPreference('sidePanel', id);
    else bottomPanelId.value = id;
  },
  close(id) {
    if (preferences.value.sidePanel === id) setPreference('sidePanel', null);
    if (bottomPanelId.value === id) bottomPanelId.value = null;
  },
  toggle(id) {
    if (workspace.isOpen(id)) workspace.close(id);
    else workspace.open(id);
  },
  isOpen: (id) => preferences.value.sidePanel === id || bottomPanelId.value === id,
  openSettings(section) {
    settingsSection.value = section ?? '';
  },
};

// Commands: run by id, from the palette, keys and device buttons, through one binding table.

const mac = isMac();
const paletteOpen = ref(false);
/** The question being asked, and the questions waiting their turn. */
const prompts = ref<{ id: number; options: PromptOptions; answer: (value: string | null) => void }[]>([]);
let promptId = 0;
function answerPrompt(value: string | null): void {
  const [first, ...rest] = prompts.value;
  prompts.value = rest;
  first?.answer(value);
}
const defaults = computed(() => defaultBindings(registry.value.allCommands().map((e) => e.command)));
const bindings = computed(() => resolveBindings(defaults.value, preferences.value.bindings));
/** Commands whose keys a text field keeps while typing in it. */
const typingKeys = computed(() => new Set(registry.value.allCommands().filter((e) => e.command.notWhileTyping).map((e) => e.command.id)));
function runCommand(id: string): boolean {
  const entry = registry.value.allCommands(ctx).find((e) => e.command.id === id);
  if (!entry || !(entry.command.enabled?.(ctx) ?? true)) return false;
  void Promise.resolve(entry.command.run(ctx)).catch((err: unknown) => console.error(err));
  return true;
}
const commands: CommandService = {
  run: runCommand,
  triggers: (id) => triggersFor(bindings.value, id),
  label: (trigger) => triggerLabel(trigger, mac),
  openPalette: () => (paletteOpen.value = true),
  prompt: (options) => new Promise((answer) => (prompts.value = [...prompts.value, { id: ++promptId, options, answer }])),
  list: () =>
    registry.value.allCommands().map(({ command, plugin }) => ({ id: command.id, title: command.title, category: plugin.title, description: command.description ?? '' })),
  commandFor: (trigger) => bindings.value.get(trigger as Trigger),
  bind(trigger, command) {
    if (parseTrigger(trigger)) setPreference('bindings', setBinding(preferences.value.bindings, defaults.value, trigger as Trigger, command));
  },
  resetBindings: () => setPreference('bindings', {}),
};

const isEditable = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
/** A field text is typed in, which has its own undo: not a slider, checkbox or list. */
const isTyping = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement &&
  (t.isContentEditable || t.tagName === 'TEXTAREA' || (t instanceof HTMLInputElement && /^(text|search|number|email|url|tel|password)$/.test(t.type)));
const root = ref<HTMLElement | null>(null);
let unbindKeys: (() => void) | null = null;
/**
 * Keys go through the bindings. Plain keys do nothing while typing in a field; keys with Ctrl,
 * Cmd or Alt work there too, unless the field used them (the SQL editor's Ctrl+Enter). Embedded in
 * a notebook, only keys pressed inside the viewer count, so the notebook keeps its own.
 */
function bindKeys(): void {
  unbindKeys?.();
  unbindKeys = null;
  const target = props.embedded ? root.value : window;
  if (!target) return;
  const handlers: Record<string, (e: KeyboardEvent) => void> = {};
  for (const [trigger, id] of bindings.value) {
    const t = parseTrigger(trigger);
    if (t?.kind !== 'key') continue;
    handlers[t.keys] = (e) => {
      // An open dialog (the palette, the settings) takes the keys for itself.
      if (paletteOpen.value || settingsSection.value !== null || prompts.value.length > 0) return;
      if (e.defaultPrevented || (isEditable(e.target) && !hasCommandModifier(t.keys)) || (isTyping(e.target) && typingKeys.value.has(id))) return;
      if (runCommand(id)) e.preventDefault();
    };
  }
  unbindKeys = tinykeys(target, handlers, { ignore: () => false });
}
watch(bindings, bindKeys);
onMounted(bindKeys);
const offDeviceButtons = onDeviceButton((press) => {
  const id = bindings.value.get(`${press.device}:${press.button}`);
  if (id) runCommand(id);
});
onBeforeUnmount(() => {
  unbindKeys?.();
  offDeviceButtons();
});

const ctx: ViewerContext = {
  store,
  doc,
  status,
  engine: () => engine,
  actions,
  theme,
  themeChoice: computed(() => (props.themeControl ? props.themeChoice : null)),
  setThemeChoice: (choice) => emit('update:themeChoice', choice),
  preferences,
  setPreference,
  workspace,
  commands,
  host: {
    embedded: props.embedded,
    desktop: desktop !== undefined,
    datasetName: props.datasetName,
    skippedFiles: props.source?.skipped ?? [],
    sources: props.sources,
  },
  viewMessage: toolbarMessage,
  get plugins() {
    return registry.value.plugins;
  },
  modifierTemplates: () => registry.value.modifierTemplates(),
  sqlResultActions: () => registry.value.sqlResultActions(),
  itemMenu: () => registry.value.itemMenu(),
  stackSteps: () => registry.value.stackSteps(),
  chartTypes: () => registry.value.chartTypes(),
  pluginEnabled: (id) => registry.value.isEnabled(id),
  holeSchemas: () => registry.value.holeSchemas(),
};

const sidePanels = computed(() => registry.value.panels('side', ctx));
const bottomPanels = computed(() => registry.value.panels('bottom', ctx));
const sidePanel = computed<PanelContribution | undefined>(() => sidePanels.value.find((p) => p.id === preferences.value.sidePanel));
const bottomPanel = computed<PanelContribution | undefined>(() => bottomPanels.value.find((p) => p.id === bottomPanelId.value));
const settingsSections = computed(() => registry.value.settings(ctx));

/** Dragging the side panel's edge or the dock's top edge. */
const mainArea = ref<HTMLElement | null>(null);
function startResize(e: PointerEvent, what: 'side' | 'dock'): void {
  const handle = e.currentTarget as HTMLElement;
  handle.setPointerCapture(e.pointerId);
  const sideLeft = (handle.parentElement?.getBoundingClientRect().left ?? 0);
  const move = (ev: PointerEvent): void => {
    if (what === 'side') {
      const w = Math.min(SIDE_WIDTH_RANGE[1], Math.max(SIDE_WIDTH_RANGE[0], ev.clientX - sideLeft));
      setPreference('sideWidth', Math.round(w));
    } else {
      const r = mainArea.value?.getBoundingClientRect();
      if (!r) return;
      const f = (r.bottom - ev.clientY) / r.height;
      setPreference('dockHeight', Math.min(DOCK_HEIGHT_RANGE[1], Math.max(DOCK_HEIGHT_RANGE[0], f)));
    }
  };
  const up = (): void => {
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', up);
    handle.removeEventListener('pointercancel', up);
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', up);
  handle.addEventListener('pointercancel', up);
}

onMounted(() => {
  if (!container.value) return;
  engine = new SceneEngine(container.value, {
    store,
    baseUrl: props.source?.baseUrl,
    fetch: props.source?.fetch,
    // A host's store already holds its document; otherwise a new dataset starts from the preferences.
    initialView: props.initialView ?? (props.store ? undefined : startingDocument(preferences.value)),
    sources: props.sources,
    theme: theme.value,
    navigation: preferences.value.navigation,
    dataTypes: registry.value.plugins.filter((p) => registry.value.isEnabled(p.id)).flatMap((p) => p.dataTypes ?? []),
    holeSchemas: registry.value.holeSchemas(),
  });
  engine.setMoveSpeed(preferences.value.moveSpeed);
  engineRef.value = engine;
  status.value = engine.status;
  engine.onStatus((s) => {
    status.value = s;
    publishInfo(s);
    emit('status', s);
    if (desktop && s.phase === 'ready' && savedView === null) savedView = currentView();
  });
  engine.onUserInteraction(() => shareHost?.userInteracted());
  // Modifiers run on DuckDB or Python, which come with their plugins.
  if (registry.value.isEnabled('sql') || registry.value.isEnabled('python')) startModifiers(engine);
  startStacks(engine);
  emit('engine', engine);
  void engine.load();
});

let modifiers: ModifierRunner | null = null;
let stopModifiers: (() => void) | null = null;

/** The scene and the document, as what reruns a runner. */
function rerunSources(e: SceneEngine): RerunSources<ViewerDocument> {
  return { status: () => e.status, onStatus: (l) => e.onStatus(l), doc: () => store.doc, subscribe: (l) => store.subscribe(l) };
}

/** Runs the document's modifiers once the scene is ready, and again as it or its data change. */
function startModifiers(e: SceneEngine): void {
  const runner = new ModifierRunner({
    doc: () => store.doc,
    tables: () => layerTables(e.tableSource()),
    database: () => (registry.value.isEnabled('sql') ? sharedDatabase() : Promise.reject(new Error('SQL modifiers need the SQL plugin; turn it on in the settings.'))),
    python: async (code, inputs) => {
      if (!registry.value.isEnabled('python')) throw new Error('Python modifiers need the Python plugin; turn it on in the settings.');
      // Its own chunk: Python loads (from the Pyodide CDN) the first time a Python modifier runs.
      const { runModifierPython } = await import('../python/runtime');
      return runModifierPython(() => engine, code, inputs);
    },
    output: (id, m, result, forget) => e.setModifierOutput(id, m.label, m.as, result, forget),
    status: (id, s) => e.setModifierStatus(id, s),
  });
  modifiers = runner;
  stopModifiers = rerunOnChange(rerunSources(e), () => void runner.check(), (d, before) => d.modifiers !== before.modifiers || d.scripts !== before.scripts, 50).stop;
}

let stacks: StackRunner | null = null;
let stopStacks: (() => void) | null = null;

/** Runs items' modifier stacks once the scene is ready, and again as they or the data change. */
function startStacks(e: SceneEngine): void {
  const runner = new StackRunner({
    doc: () => store.doc,
    stepTypes: () => registry.value.stackSteps(),
    input: (id) => e.stackInput(id),
    env: {
      sql: async (input, query) => {
        if (!registry.value.isEnabled('sql')) throw new Error('SQL steps need the SQL plugin; turn it on in the settings.');
        return fromArrow(await (await sharedDatabase()).over(input, query));
      },
      python: async (code, input) => {
        if (!registry.value.isEnabled('python')) throw new Error('Python steps need the Python plugin; turn it on in the settings.');
        const { runModifierPython } = await import('../python/runtime');
        return runModifierPython(() => engine, code, { table: input });
      },
    },
    output: (id, result) => e.setStackOutput(id, result),
    status: (id, s) => e.setStackStatus(id, s),
  });
  stacks = runner;
  const rerun = rerunOnChange(rerunSources(e), () => void runner.check(), (d, before) => d.stacks !== before.stacks, 30);
  const stopWatch = watch(() => registry.value.stackSteps().map((t) => t.id).join(), rerun.soon);
  stopStacks = () => {
    rerun.stop();
    stopWatch();
  };
}

watch(theme, (t) => engine?.setTheme(t));

onBeforeUnmount(() => {
  stopSharing();
  unsubscribeDoc();
  unsubscribeEdits();
  unsubscribeConsent();
  unwatchConsent();
  unsubscribeSave?.();
  clearTimeout(editedTimer);
  stopModifiers?.();
  modifiers?.dispose();
  stopStacks?.();
  stacks?.dispose();
  engine?.dispose();
  engine = null;
  engineRef.value = null;
});
</script>

<template>
  <div ref="root" class="zmap-scene" :class="{ chrome: panel }" :data-theme="theme">
    <AppToolbar v-if="panel" :ctx="ctx" :registry="registry" />
    <div class="body">
      <nav v-if="panel" class="activity" aria-label="Panels">
        <button
          v-for="p in sidePanels"
          :key="p.id"
          type="button"
          :class="{ active: sidePanel?.id === p.id }"
          :aria-pressed="sidePanel?.id === p.id"
          :title="p.description ? `${p.title}: ${p.description}` : p.title"
          :data-panel="p.id"
          @click="workspace.toggle(p.id)"
        >
          <Icon :name="p.icon" :size="20" />
        </button>
        <div v-if="bottomPanels.length" class="activity-rule"></div>
        <button
          v-for="p in bottomPanels"
          :key="p.id"
          type="button"
          :class="{ active: bottomPanel?.id === p.id }"
          :aria-pressed="bottomPanel?.id === p.id"
          :title="p.description ? `${p.title}: ${p.description}` : p.title"
          :data-panel="p.id"
          @click="workspace.toggle(p.id)"
        >
          <Icon :name="p.icon" :size="20" />
        </button>
      </nav>
      <aside v-if="panel && sidePanel" class="side" :style="{ width: `${preferences.sideWidth}px` }" :aria-label="sidePanel.title">
        <header class="side-header">
          <h2>{{ sidePanel.title }}</h2>
          <button type="button" class="icon-button" :title="`Hide ${sidePanel.title}`" @click="workspace.close(sidePanel.id)">
            <Icon name="chevronLeft" :size="16" />
          </button>
        </header>
        <div class="side-body">
          <component :is="sidePanel.component" v-if="phase === 'ready'" :ctx="ctx" @close="workspace.close(sidePanel.id)" />
          <p v-else class="muted">{{ phase === 'loading' ? 'Loading…' : 'No dataset loaded.' }}</p>
        </div>
        <div class="resize-x" title="Drag to resize" @pointerdown.prevent="startResize($event, 'side')"></div>
      </aside>
      <div ref="mainArea" class="main">
        <div class="stage">
          <div ref="container" class="viewport" :class="{ measuring: status?.measure.active }" @pointerdown="onPointerDown" @pointerup="onPointerUp" @dblclick="onDoubleClick"></div>
          <SceneLabels v-if="phase === 'ready'" :engine="engineRef" />
          <MeasureCard
            v-if="phase === 'ready' && status && (status.measure.active || status.measure.points.length)"
            :engine="engineRef"
            :measure="status.measure"
            :measurement="doc.measurement"
            @change="actions.set(['measurement'], $event)"
          />
          <aside
            v-if="pointInfo"
            class="point-info"
            :style="{ left: `${pointInfo.at.x + 12}px`, top: `${pointInfo.at.y + 12}px` }"
            :aria-label="pointInfo.mesh ? 'Picked feature' : 'Picked point'"
            @keydown.esc="pointInfo = null"
          >
            <header>
              <strong>{{ pointInfo.label }}</strong>
              <button type="button" class="close" title="Close" @click="pointInfo = null">×</button>
            </header>
            <dl>
              <template v-for="[k, v] in pointInfo.record" :key="k">
                <dt>{{ k }}</dt>
                <dd>{{ v }}</dd>
              </template>
            </dl>
            <div v-if="picked && picked.detail !== 'unavailable'" class="detail">
              <button v-if="picked.detail === 'simplified'" type="button" @click="void engine?.showFullDetail(picked.layer, picked.row)">Full detail</button>
              <button v-else type="button" @click="engine?.showSimplified(picked.layer, picked.row)">
                {{ picked.detail === 'loading' ? 'Cancel' : 'Simplified' }}
              </button>
              <span v-if="picked.detail === 'loading'" role="status">Loading full detail…</span>
              <p v-if="picked.error" class="error">Full detail failed: {{ picked.error }}</p>
            </div>
          </aside>
          <div v-if="phase === 'ready' && status" class="overlay-right">
            <NavControls
              v-if="preferences.navControls"
              :mode="preferences.navigation"
              :engine="engineRef"
              @update:mode="setPreference('navigation', $event)"
            />
            <Minimap :engine="engineRef" :status="status" :open="preferences.minimap" @update:open="setPreference('minimap', $event)" />
          </div>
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
          <div v-else-if="phase === 'ready' && status && status.extent === null" class="overlay">
            An empty scene. Drop files here, or
            <button type="button" class="reset" @click="actions.pickFiles()">Open files…</button>
          </div>
        </div>
        <!-- Hidden rather than removed when closed, so a panel (the Python editor) keeps its state. -->
        <section v-if="panel" v-show="bottomPanel" class="dock" :style="{ height: `${preferences.dockHeight * 100}%` }">
          <div class="resize-y" title="Drag to resize" @pointerdown.prevent="startResize($event, 'dock')"></div>
          <header class="dock-tabs">
            <button
              v-for="p in bottomPanels"
              :key="p.id"
              type="button"
              class="tab"
              :class="{ active: p.id === bottomPanel?.id }"
              :title="p.description"
              @click="workspace.open(p.id)"
            >
              <Icon :name="p.icon" :size="14" />
              {{ p.title }}
            </button>
            <span class="spacer"></span>
            <button type="button" class="icon-button" title="Close the panel" @click="bottomPanelId = null">
              <Icon name="close" :size="14" />
            </button>
          </header>
          <div class="dock-body">
            <KeepAlive>
              <component :is="bottomPanel.component" v-if="bottomPanel && phase === 'ready'" :key="bottomPanel.id" :ctx="ctx" @close="bottomPanelId = null" />
            </KeepAlive>
          </div>
        </section>
      </div>
    </div>
    <CommandPalette v-if="paletteOpen" :ctx="ctx" :registry="registry" @close="paletteOpen = false" />
    <InputPrompt v-if="prompts.length > 0" :key="prompts[0].id" :options="prompts[0].options" @answer="answerPrompt" />
    <CodeConsentPrompt v-if="waitingCode.length > 0" :waiting="waitingCode" @answer="(run) => (run ? codeConsent.allow() : codeConsent.decline())" />
    <SettingsDialog
      v-if="settingsSection !== null"
      :ctx="ctx"
      :sections="settingsSections"
      :initial="settingsSection || undefined"
      @close="settingsSection = null"
    />
    <input ref="viewPicker" type="file" accept=".json,application/json" hidden @change="pickView" />
    <input ref="filesPicker" type="file" multiple hidden @change="pickFiles" />
  </div>
</template>

<style scoped>
.zmap-scene {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  container: workbench / inline-size;
  font-size: 0.85rem;
}
.body {
  flex: 1;
  min-height: 0;
  display: flex;
}
.activity {
  flex: none;
  width: 2.75rem;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 0.4rem 0;
  background: var(--zv-chrome-bg);
  border-right: 1px solid var(--zv-rule);
}
.activity button {
  width: 2.25rem;
  height: 2.25rem;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--zv-muted);
  background: none;
  border: none;
  border-radius: 6px;
  cursor: pointer;
  position: relative;
}
.activity button:hover {
  color: var(--zv-text);
  background: var(--zv-hover);
}
.activity button.active {
  color: var(--zv-text);
  background: var(--zv-active);
}
.activity button.active::before {
  content: '';
  position: absolute;
  left: -0.25rem;
  top: 0.4rem;
  bottom: 0.4rem;
  width: 2px;
  border-radius: 1px;
  background: var(--zv-accent);
}
.activity-rule {
  width: 1.4rem;
  margin: 0.3rem 0;
  border-top: 1px solid var(--zv-rule);
}
.spacer {
  flex: 1;
}
.side {
  flex: none;
  position: relative;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--zv-page-bg);
  border-right: 1px solid var(--zv-rule);
}
.side-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.5rem 0.5rem 0.25rem 0.8rem;
}
.side-header h2 {
  margin: 0;
  font-size: 0.75rem;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--zv-muted);
}
.side-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0.3rem 0.8rem 0.8rem;
}
.icon-button {
  display: flex;
  padding: 3px;
  color: var(--zv-muted);
  background: none;
  border: none;
  border-radius: 4px;
  cursor: pointer;
}
.icon-button:hover {
  color: var(--zv-text);
  background: var(--zv-hover);
}
.resize-x {
  position: absolute;
  top: 0;
  right: -3px;
  bottom: 0;
  width: 6px;
  cursor: col-resize;
  z-index: 5;
}
.resize-x:hover,
.resize-y:hover {
  background: var(--zv-accent);
  opacity: 0.5;
}
.main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.stage {
  flex: 1;
  min-height: 0;
  position: relative;
}
.viewport {
  position: absolute;
  inset: 0;
}
.viewport.measuring {
  cursor: crosshair;
}
.point-info {
  position: absolute;
  z-index: 2;
  max-width: 18rem;
  max-height: 50%;
  overflow: auto;
  padding: 0.35rem 0.55rem 0.45rem;
  border: 1px solid var(--zv-rule);
  border-radius: 6px;
  background: var(--zv-overlay-bg);
  color: var(--zv-text);
  font-size: 0.78rem;
  box-shadow: 0 2px 8px rgb(0 0 0 / 25%);
}
.point-info header {
  display: flex;
  justify-content: space-between;
  gap: 0.5rem;
  margin-bottom: 0.2rem;
}
.point-info .close {
  background: none;
  border: none;
  color: inherit;
  cursor: pointer;
  padding: 0;
  font-size: 1rem;
  line-height: 1;
}
.point-info dl {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 0.05rem 0.6rem;
  margin: 0;
}
.point-info dt {
  color: var(--zv-muted);
}
.point-info dd {
  margin: 0;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.point-info .detail {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem;
  margin-top: 0.35rem;
}
.point-info .error {
  margin: 0;
  width: 100%;
  overflow-wrap: anywhere;
}
.overlay-right {
  position: absolute;
  top: 0.75rem;
  right: 0.75rem;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 0.35rem;
  max-height: calc(100% - 1.5rem);
  pointer-events: none;
}
.overlay-right > * {
  pointer-events: auto;
}
.dock {
  flex: none;
  position: relative;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--zv-page-bg);
  border-top: 1px solid var(--zv-rule);
}
.resize-y {
  position: absolute;
  left: 0;
  right: 0;
  top: -3px;
  height: 6px;
  cursor: row-resize;
  z-index: 5;
}
.dock-tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 0.25rem 0.5rem 0;
  border-bottom: 1px solid var(--zv-rule);
}
.tab {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.3rem 0.6rem;
  font: inherit;
  font-size: 0.8rem;
  color: var(--zv-muted);
  background: none;
  border: none;
  border-bottom: 2px solid transparent;
  cursor: pointer;
}
.tab.active {
  color: var(--zv-text);
  border-bottom-color: var(--zv-accent);
}
.dock-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
}
.muted {
  color: var(--zv-muted);
}
.overlay {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  padding: 0.75rem 1.25rem;
  border-radius: 6px;
  background: var(--zv-overlay-bg);
}
.overlay.error {
  color: var(--zv-error);
}
</style>
