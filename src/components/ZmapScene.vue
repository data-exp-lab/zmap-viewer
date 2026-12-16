<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue';
import '@kitware/vtk.js/Rendering/Profiles/Geometry';
import vtkGenericRenderWindow from '@kitware/vtk.js/Rendering/Misc/GenericRenderWindow';
import type { vtkColorTransferFunction } from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import type { vtkInteractorStyle } from '@kitware/vtk.js/Rendering/Core/InteractorStyle';
import { DATA_BASE_URL, DatasetMissingError, loadDataset, type Dataset, type Fetch, type Surface } from '../data/dataset';
import type { DataSource } from '../data/droppedFiles';
import { loadSceneTransform, type SceneTransform } from '../geo/crs';
import { RemoteLayerController, type RemoteView } from '../remote/controller';
import { remoteSources } from '../remote/sources';
import {
  applyColormap,
  applyElevationRange,
  buildElevationLut,
  COLORMAPS,
  cssGradient,
  DEFAULT_COLORMAP,
  formatFeet,
  type ColormapName,
} from '../scene/colorMap';
import { colorRanges, type Range, type ScaleMember } from '../scene/colorScale';
import { computeFootprint, type Box, type Footprint } from '../scene/footprint';
import { SurfaceLayer, type Bounds, type Vec3 } from '../scene/layers';
import { PointCloudLayer } from '../scene/pointCloud';
import { BoundaryLayer } from '../scene/boundaryLayer';
import { FetchOutlineLayer, outlineToScene } from '../scene/fetchOutline';
import { flatDrapeTarget } from '../scene/boundaries/drape';
import BoundaryControls from './BoundaryControls.vue';
import RemoteLayerRow, { type RemoteRow } from './RemoteLayerRow.vue';
import ShareControls from './ShareControls.vue';
import { CameraMotion } from '../share/motion';
import { ShareHost, type PeerView, type ViewSource } from '../share/session';
import { joinHash, newRoomKey } from '../share/transport';
import {
  domainBox,
  domainFrame,
  fromDomainFrame,
  toDomainFrame,
  type CameraState,
  type SceneParams,
} from '../share/viewState';

const props = defineProps<{ source?: DataSource }>();
const emit = defineEmits<{ browse: [] }>();
const baseUrl = computed(() => props.source?.baseUrl ?? DATA_BASE_URL);
const fetchFn = computed<Fetch>(() => props.source?.fetch ?? ((url) => fetch(url)));
const skippedFiles = computed(() => props.source?.skipped ?? []);

const DEFAULT_VE = 25;
const DEFAULT_POINT_SIZE = 2;

type ColorMode = 'unit' | 'elevation';

interface LayerControl {
  id: string;
  label: string;
  color: string;
  visible: boolean;
  opacity: number;
}

const container = ref<HTMLDivElement | null>(null);
const status = ref<'loading' | 'ready' | 'missing' | 'error'>('loading');
const errorMessage = ref('');

const layerControls = reactive<LayerControl[]>([]);
const verticalExaggeration = ref(DEFAULT_VE);
const colorMode = ref<ColorMode>('unit');
/** The range the surfaces' elevation colors span, shown in their legend. */
const zRange = ref<[number, number]>([0, 0]);
/** zmin to zmax over all surfaces: their range when not sharing a scale. */
let surfaceRange: Range | null = null;
const surfaceColormap = ref<ColormapName>(DEFAULT_COLORMAP);
const legendGradient = ref('');
const panelOpen = ref(true);
const sceneTransform = shallowRef<SceneTransform | null>(null);
const datumWarning = ref('');
const remoteRows = ref<RemoteRow[]>([]);
/**
 * Shown remote layers with data always share one color scale; this adds the shown surfaces to it.
 * Off by default: depths between surfaces span far more than surface relief, which would wash out.
 */
const surfacesShareScale = ref(false);
/** Top of the shown remote layers without stray spikes, for the flat drape plane. */
const remoteTop = ref<number | null>(null);
const boundaryLayer = shallowRef<BoundaryLayer | null>(null);
const surfaceEntries = shallowRef<Surface[]>([]);

let grw: vtkGenericRenderWindow | null = null;
let resizeObserver: ResizeObserver | null = null;
let layers: SurfaceLayer[] = [];
let elevationLut: vtkColorTransferFunction | null = null;
let disposed = false;
const remotes = new Map<string, { layer: PointCloudLayer; controller: RemoteLayerController<object> }>();
const outlines = new Map<string, FetchOutlineLayer>();
let remoteOrigin: Vec3 = [0, 0, 0];
let interactionSubscriptions: { unsubscribe(): void }[] = [];

const shareLink = ref<string | null>(null);
const sharePeers = ref<PeerView[]>([]);
const shareActive = ref<ViewSource>('self');
let shareHost: ShareHost | null = null;
/** Bumped by each start or stop, so a start that finishes after a stop is dropped. */
let shareGeneration = 0;
const VIEW_CHANGED_INTERVAL_MS = 500;
let lastViewChanged = 0;

function render(): void {
  grw?.getRenderWindow().render();
}

function getWorldCamera(): CameraState {
  const camera = grw!.getRenderer().getActiveCamera();
  return {
    position: camera.getPosition(),
    focalPoint: camera.getFocalPoint(),
    viewUp: camera.getViewUp(),
    viewAngle: camera.getViewAngle(),
    parallel: camera.getParallelProjection(),
    parallelScale: camera.getParallelScale(),
  };
}

function setWorldCamera(c: CameraState): void {
  if (!grw) return;
  const renderer = grw.getRenderer();
  const camera = renderer.getActiveCamera();
  camera.setPosition(...c.position);
  camera.setFocalPoint(...c.focalPoint);
  camera.setViewUp(...c.viewUp);
  camera.setViewAngle(c.viewAngle);
  camera.setParallelProjection(c.parallel);
  camera.setParallelScale(c.parallelScale);
  renderer.resetCameraClippingRange();
  render();
  // Remote-layer planning follows the view, but need not run on every frame of a move.
  const now = performance.now();
  if (now - lastViewChanged > VIEW_CHANGED_INTERVAL_MS) {
    lastViewChanged = now;
    viewChanged();
  }
}

const motion = new CameraMotion({
  get: getWorldCamera,
  set: setWorldCamera,
  onSettle: viewChanged,
});

const currentFrame = () => domainFrame(sceneBounds(1), verticalExaggeration.value);

const sceneParams = computed<SceneParams | null>(() => {
  if (status.value !== 'ready') return null;
  return {
    v: 1,
    verticalExaggeration: verticalExaggeration.value,
    colorMode: colorMode.value,
    colormap: surfaceColormap.value,
    zRange: [zRange.value[0], zRange.value[1]],
    domainBox: domainBox(sceneBounds(1), verticalExaggeration.value),
    surfaces: layerControls.map(({ id, label, color, visible, opacity }) => ({ id, label, color, visible, opacity })),
  };
});

async function startSharing(): Promise<void> {
  if (shareHost || !grw) return;
  const generation = ++shareGeneration;
  // Loaded on demand, so a viewer that never shares never contacts the signalling relays.
  const { trysteroTransport } = await import('../share/trysteroTransport');
  if (generation !== shareGeneration || disposed) return;
  const key = newRoomKey();
  shareHost = new ShareHost(trysteroTransport(key), {
    camera: {
      get: () => toDomainFrame(getWorldCamera(), currentFrame()),
      jumpTo: (c) => motion.jumpTo(fromDomainFrame(c, currentFrame())),
      track: (c) => motion.track(fromDomainFrame(c, currentFrame())),
      stop: () => motion.stop(),
    },
    onPeers: (peers) => {
      sharePeers.value = peers;
    },
    onActive: (active) => {
      shareActive.value = active;
    },
  });
  if (sceneParams.value) shareHost.setParams(sceneParams.value);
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

watch(sceneParams, (p) => {
  if (p) shareHost?.setParams(p);
});

function sceneBounds(zScale: number): Bounds {
  const b: Bounds = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
  for (const layer of layers) {
    const d = layer.dataBounds;
    const [ox, oy, oz] = layer.origin;
    b[0] = Math.min(b[0], d[0] + ox);
    b[1] = Math.max(b[1], d[1] + ox);
    b[2] = Math.min(b[2], d[2] + oy);
    b[3] = Math.max(b[3], d[3] + oy);
    b[4] = Math.min(b[4], (d[4] + oz) * zScale);
    b[5] = Math.max(b[5], (d[5] + oz) * zScale);
  }
  return b;
}

/** Oblique view from the SE, looking NW and down. */
function resetCamera(zScale: number): void {
  if (!grw || layers.length === 0) return;
  const renderer = grw.getRenderer();
  const camera = renderer.getActiveCamera();
  const b = sceneBounds(zScale);
  const focal: [number, number, number] = [(b[0] + b[1]) / 2, (b[2] + b[3]) / 2, (b[4] + b[5]) / 2];
  camera.setFocalPoint(...focal);
  camera.setPosition(focal[0] + 1, focal[1] - 1, focal[2] + 0.8);
  camera.setViewUp(0, 0, 1);
  renderer.resetCamera(b);
  renderer.resetCameraClippingRange();
  grw.getRenderWindow().render();
  viewChanged();
}

function viewChanged(): void {
  for (const { controller } of remotes.values()) controller.viewChanged();
  updateOutlines();
}

/** Recomputes the shown fetch-area outlines from the current view; needs no data or requests. */
function updateOutlines(): void {
  const transform = sceneTransform.value;
  const z = flatDrapeTarget(surfaceEntries.value)?.grid.values[0];
  const footprint = viewFootprint();
  let any = false;
  for (const row of remoteRows.value) {
    const outline = outlines.get(row.id);
    if (!outline || !row.showOutline) continue;
    const source = remoteSources.find((src) => src.id === row.id);
    const ring = transform && footprint && z !== undefined ? source?.fetchArea?.(footprint, transform) : null;
    outline.setOutline(ring && transform && z !== undefined ? outlineToScene(ring, transform, z, remoteOrigin) : null);
    any = true;
  }
  if (any) render();
}

function setRemoteOutline(row: RemoteRow, show: boolean): void {
  const outline = outlines.get(row.id);
  if (!outline) return;
  row.showOutline = show;
  outline.setVisible(show);
  if (show) updateOutlines();
  else render();
}

function remoteView(): RemoteView | null {
  const transform = sceneTransform.value;
  const footprint = viewFootprint();
  if (!transform || !footprint) return null;
  return { footprint, ctx: { transform, origin: remoteOrigin, fetch: (url, init) => fetch(url, init) } };
}

/** Rows start hidden and empty. They need the CRS, so there are none without it. */
function createRemoteLayers(): void {
  if (disposed || !grw || !sceneTransform.value) return;
  const renderer = grw.getRenderer();
  const b = sceneBounds(1);
  remoteOrigin = [Math.round((b[0] + b[1]) / 2), Math.round((b[2] + b[3]) / 2), 0];

  remoteRows.value = remoteSources.map((source) => ({
    id: source.id,
    label: source.label,
    attribution: source.attribution,
    settingsSchema: source.settingsSchema,
    visible: false,
    showOutline: false,
    pointSize: DEFAULT_POINT_SIZE,
    opacity: 1,
    colormap: DEFAULT_COLORMAP,
    legend: null,
    livePlanning: source.livePlanning,
    state: {
      status: 'idle',
      settings: source.defaultSettings,
      plan: null,
      planCurrent: false,
      progress: null,
      loaded: null,
      error: null,
    },
  }));

  for (const [i, source] of remoteSources.entries()) {
    const row = remoteRows.value[i];
    const layer = new PointCloudLayer(source.id, source.label);
    layer.setVisible(false);
    layer.setPointSize(DEFAULT_POINT_SIZE);
    layer.setZScale(verticalExaggeration.value);
    for (const actor of layer.actors) renderer.addActor(actor);
    const outline = new FetchOutlineLayer(source.id, remoteOrigin);
    outline.setZScale(verticalExaggeration.value);
    renderer.addActor(outline.actor);
    outlines.set(source.id, outline);

    const controller = new RemoteLayerController<object>({
      source,
      getView: remoteView,
      onChange: (state) => {
        row.state = state;
      },
      layer: {
        setData: (data) => {
          layer.setData(data);
          colorScalesChanged();
          remoteTopChanged();
          renderer.resetCameraClippingRange();
          render();
        },
      },
    });
    row.state = controller.state;
    remotes.set(source.id, { layer, controller });
  }
}

/** Lines start hidden. They need the CRS, so there are none without it. */
function createBoundaryLayer(): void {
  if (disposed || !grw || !sceneTransform.value) return;
  const b = sceneBounds(1);
  const layer = new BoundaryLayer([Math.round((b[0] + b[1]) / 2), Math.round((b[2] + b[3]) / 2), 0]);
  layer.setZScale(verticalExaggeration.value);
  for (const actor of layer.actors) grw.getRenderer().addActor(actor);
  boundaryLayer.value = layer;
}

/** The shown remote layers that have data. */
function shownRemotes(): { row: RemoteRow; layer: PointCloudLayer }[] {
  return remoteRows.value.flatMap((row) => {
    const layer = remotes.get(row.id)?.layer;
    return row.visible && layer?.elevationRange ? [{ row, layer }] : [];
  });
}

/** zmin to zmax of the shown surfaces, or null when none is shown or they are not colored by elevation. */
function shownSurfaceRange(): Range | null {
  if (colorMode.value !== 'elevation') return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (const [i, entry] of surfaceEntries.value.entries()) {
    if (!layerControls[i]?.visible) continue;
    lo = Math.min(lo, entry.zmin);
    hi = Math.max(hi, entry.zmax);
  }
  return lo <= hi ? [lo, hi] : null;
}

/** Applies the shared or own color range to the surfaces and every remote layer, and updates the legends. */
function colorScalesChanged(): void {
  const remoteLayers = remoteRows.value.map((row) => ({ row, layer: remotes.get(row.id)?.layer }));
  const members: ScaleMember[] = [
    { own: surfaceRange, contributes: surfacesShareScale.value ? shownSurfaceRange() : null },
    ...remoteLayers.map(({ row, layer }) => ({
      own: layer?.elevationRange ?? null,
      contributes: row.visible ? (layer?.elevationRange ?? null) : null,
    })),
  ];
  const [surfaces, ...remoteRanges] = colorRanges(members, true);
  if (elevationLut && surfaces) {
    const [lo, hi] = surfaces;
    // A zero-width mapping range cannot be sampled.
    applyElevationRange(elevationLut, lo, hi > lo ? hi : lo + 1);
    zRange.value = [lo, hi];
    legendGradient.value = cssGradient(elevationLut, lo, hi);
  }
  for (const [i, { row, layer }] of remoteLayers.entries()) {
    if (!layer) continue;
    const range = remoteRanges[i];
    layer.setColorRange(range && range !== layer.elevationRange ? range : null);
    updateRemoteLegend(row, layer);
  }
}

/** The flat drape plane stays above the shown remote layers, apart from their stray spikes. */
function remoteTopChanged(): void {
  const tops = shownRemotes().flatMap(({ layer }) => (layer.top === null ? [] : [layer.top]));
  remoteTop.value = tops.length > 0 ? Math.max(...tops) : null;
}

function updateRemoteLegend(row: RemoteRow, layer: PointCloudLayer): void {
  const range = layer.colorRange;
  row.legend = range && { range, gradient: cssGradient(layer.lut, ...range) };
}

function setRemoteVisible(row: RemoteRow, visible: boolean): void {
  const remote = remotes.get(row.id);
  if (!remote) return;
  row.visible = visible;
  remote.layer.setVisible(visible);
  remote.controller.setActive(visible);
  colorScalesChanged();
  remoteTopChanged();
  grw?.getRenderer().resetCameraClippingRange();
  render();
}

function fetchRemote(row: RemoteRow): void {
  // Fetch first, so that showing the row does not start a second plan.
  const confirmed = row.state.status === 'over-budget' && row.state.planCurrent;
  void remotes.get(row.id)?.controller.fetch({ confirmed });
  setRemoteVisible(row, true);
}

function setRemotePointSize(row: RemoteRow, size: number): void {
  row.pointSize = size;
  remotes.get(row.id)?.layer.setPointSize(size);
  render();
}

function setRemoteOpacity(row: RemoteRow, opacity: number): void {
  row.opacity = opacity;
  remotes.get(row.id)?.layer.setOpacity(opacity);
  render();
}

function setRemoteColormap(row: RemoteRow, name: ColormapName): void {
  const layer = remotes.get(row.id)?.layer;
  if (!layer) return;
  row.colormap = name;
  layer.setColormap(name);
  updateRemoteLegend(row, layer);
  render();
}

/**
 * Null until the CRS is loaded. The ground in view is clipped to the surfaces' extent. `maxDistance`
 * is in scene units; by default, corners past the horizon reach across the whole extent.
 */
function viewFootprint(maxDistance?: number, groundFt?: number): Footprint | null {
  const transform = sceneTransform.value;
  if (!grw || !transform || layers.length === 0) return null;
  const b = sceneBounds(1);
  const domain: Box = [b[0], b[1], b[2], b[3]];
  const [width, height] = grw.getApiSpecificRenderWindow().getSize();
  if (!width || !height) return null;
  const camera = grw.getRenderer().getActiveCamera();
  return computeFootprint({
    camera: {
      position: camera.getPosition(),
      focalPoint: camera.getFocalPoint(),
      viewUp: camera.getViewUp(),
      viewAngle: camera.getViewAngle(),
      parallelProjection: camera.getParallelProjection(),
      parallelScale: camera.getParallelScale(),
    },
    viewport: { width, height },
    verticalExaggeration: verticalExaggeration.value,
    groundFt,
    maxDistance: maxDistance ?? 2 * Math.hypot(b[1] - b[0], b[3] - b[2]),
    linearUnitMeters: transform.linearUnitMeters,
    domain,
  });
}

/** A CRS that cannot be read leaves the surfaces usable, so it only warns. */
async function loadCrs(dataset: Dataset): Promise<void> {
  try {
    sceneTransform.value = await loadSceneTransform(dataset.layout, baseUrl.value, fetchFn.value);
    datumWarning.value = sceneTransform.value.datumWarning ?? '';
  } catch (err) {
    console.error(err);
    datumWarning.value = `Coordinate system unavailable: ${err instanceof Error ? err.message : String(err)}`;
  }
}

async function loadScene(): Promise<void> {
  let dataset: Dataset;
  try {
    dataset = await loadDataset(baseUrl.value, fetchFn.value);
  } catch (err) {
    if (err instanceof DatasetMissingError) {
      status.value = 'missing';
      return;
    }
    throw err;
  }
  const entries = dataset.surfaces;
  if (disposed || !grw) return;

  layers = entries.map((e) => new SurfaceLayer(e));
  surfaceEntries.value = entries;
  const zmin = Math.min(...entries.map((e) => e.zmin));
  const zmax = Math.max(...entries.map((e) => e.zmax));
  elevationLut = buildElevationLut(zmin, zmax, surfaceColormap.value);
  surfaceRange = [zmin, zmax];
  zRange.value = [zmin, zmax];
  legendGradient.value = cssGradient(elevationLut, zmin, zmax);

  const renderer = grw.getRenderer();
  for (const layer of layers) {
    layer.setZScale(verticalExaggeration.value);
    layer.setElevationColoring(colorMode.value === 'elevation' ? elevationLut : null);
    for (const actor of layer.actors) renderer.addActor(actor);
  }
  layerControls.splice(
    0,
    layerControls.length,
    ...layers.map((l) => ({ id: l.id, label: l.label, color: l.color, visible: true, opacity: 1 })),
  );
  status.value = 'ready';
  resetCamera(verticalExaggeration.value);
  await loadCrs(dataset);
  createRemoteLayers();
  createBoundaryLayer();
}

watch(
  layerControls,
  (controls) => {
    for (const c of controls) {
      const layer = layers.find((l) => l.id === c.id);
      if (!layer) continue;
      layer.setVisible(c.visible);
      layer.setOpacity(c.opacity);
    }
    colorScalesChanged();
    render();
  },
  { deep: true },
);

watch(verticalExaggeration, (ve) => {
  for (const layer of layers) layer.setZScale(ve);
  for (const { layer } of remotes.values()) layer.setZScale(ve);
  boundaryLayer.value?.setZScale(ve);
  for (const outline of outlines.values()) outline.setZScale(ve);
  grw?.getRenderer().resetCameraClippingRange();
  render();
  viewChanged();
});

watch(surfacesShareScale, () => {
  colorScalesChanged();
  render();
});

watch(surfaceColormap, (name) => {
  if (!elevationLut) return;
  applyColormap(elevationLut, name);
  legendGradient.value = cssGradient(elevationLut, ...zRange.value);
  render();
});

function onResetCamera(): void {
  motion.stop();
  shareHost?.userInteracted();
  resetCamera(verticalExaggeration.value);
}

const allSurfacesVisible = computed(() => layerControls.length > 0 && layerControls.every((c) => c.visible));
const someSurfacesVisible = computed(() => layerControls.some((c) => c.visible));

/** Shows every surface, or hides them all if all are already shown. */
function toggleAllSurfaces(): void {
  const visible = !allSurfacesVisible.value;
  for (const c of layerControls) c.visible = visible;
}

watch(colorMode, (mode) => {
  for (const layer of layers) layer.setElevationColoring(mode === 'elevation' ? elevationLut : null);
  colorScalesChanged();
  render();
});

defineExpose({ sceneTransform, viewFootprint });

onMounted(() => {
  if (!container.value) return;
  grw = vtkGenericRenderWindow.newInstance({ background: [0.12, 0.12, 0.14], listenWindowResize: false });
  grw.setContainer(container.value);
  grw.resize();
  resizeObserver = new ResizeObserver(() => {
    grw?.resize();
    viewChanged();
  });
  resizeObserver.observe(container.value);
  // The style, not the interactor, emits this after drag, wheel and pinch interactions.
  const style = grw.getInteractor().getInteractorStyle() as vtkInteractorStyle;
  interactionSubscriptions = [
    style.onEndInteractionEvent(viewChanged),
    style.onStartInteractionEvent(() => {
      motion.stop();
      shareHost?.userInteracted();
    }),
  ];

  loadScene().catch((err: unknown) => {
    console.error(err);
    errorMessage.value = err instanceof Error ? err.message : String(err);
    status.value = 'error';
  });
});

onBeforeUnmount(() => {
  disposed = true;
  resizeObserver?.disconnect();
  resizeObserver = null;
  for (const s of interactionSubscriptions) s.unsubscribe();
  interactionSubscriptions = [];
  stopSharing();
  motion.stop();
  for (const { layer, controller } of remotes.values()) {
    controller.dispose();
    layer.dispose();
  }
  remotes.clear();
  for (const outline of outlines.values()) outline.dispose();
  outlines.clear();
  boundaryLayer.value?.dispose();
  boundaryLayer.value = null;
  for (const layer of layers) layer.dispose();
  layers = [];
  elevationLut?.delete();
  elevationLut = null;
  grw?.delete();
  grw = null;
});
</script>

<template>
  <div class="zmap-scene">
    <div ref="container" class="viewport"></div>
    <aside v-if="status === 'ready'" class="panel">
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
      <p v-if="datumWarning" class="datum-warning">{{ datumWarning }}</p>
      <details v-if="skippedFiles.length" class="datum-warning">
        <summary>{{ skippedFiles.length }} file(s) skipped (not ZMAP)</summary>
        <ul>
          <li v-for="s in skippedFiles" :key="s.name">{{ s.name }}: {{ s.error }}</li>
        </ul>
      </details>
      <button type="button" class="reset" @click="emit('browse')">Load folder…</button>
      <template v-if="panelOpen">
        <ul class="layers">
          <li v-for="c in layerControls" :key="c.id" class="layer-row">
            <label class="layer-toggle">
              <input v-model="c.visible" type="checkbox" />
              <span class="swatch" :style="{ background: c.color }"></span>
              <span class="layer-label">{{ c.label }}</span>
            </label>
            <input
              v-model.number="c.opacity"
              type="range"
              min="0"
              max="1"
              step="0.05"
              :disabled="!c.visible"
              :title="`Opacity ${Math.round(c.opacity * 100)}%`"
            />
          </li>
        </ul>

        <label class="field">
          <span>Vertical exaggeration: {{ verticalExaggeration }}×</span>
          <input v-model.number="verticalExaggeration" type="range" min="1" max="100" step="1" />
        </label>

        <fieldset class="field coloring">
          <legend>Coloring</legend>
          <label><input v-model="colorMode" type="radio" value="unit" /> Unit color</label>
          <label><input v-model="colorMode" type="radio" value="elevation" /> Elevation</label>
        </fieldset>

        <label v-if="colorMode === 'elevation'" class="colormap">
          <span>Colormap</span>
          <select v-model="surfaceColormap">
            <option v-for="name in COLORMAPS" :key="name" :value="name">{{ name }}</option>
          </select>
        </label>

        <label v-if="colorMode === 'elevation'" class="shared-scale">
          <input v-model="surfacesShareScale" type="checkbox" /> Share color scale with remote layers
        </label>

        <div v-if="colorMode === 'elevation'" class="legend">
          <div class="legend-bar" :style="{ background: legendGradient }"></div>
          <div class="legend-labels">
            <span>{{ formatFeet(zRange[1]) }}</span>
            <span>{{ formatFeet((zRange[0] + zRange[1]) / 2) }}</span>
            <span>{{ formatFeet(zRange[0]) }}</span>
          </div>
        </div>

        <button type="button" class="reset" @click="onResetCamera">Reset camera</button>

        <BoundaryControls
          v-if="boundaryLayer && sceneTransform"
          :layer="boundaryLayer"
          :transform="sceneTransform"
          :surfaces="surfaceEntries"
          :min-top="remoteTop"
          @render="render"
        />

        <section v-if="remoteRows.length" class="remote">
          <h2>Remote layers</h2>
          <ul class="layers">
            <RemoteLayerRow
              v-for="row in remoteRows"
              :key="row.id"
              :row="row"
              @visible="setRemoteVisible(row, $event)"
              @fetch="fetchRemote(row)"
              @check="remotes.get(row.id)?.controller.check()"
              @cancel="remotes.get(row.id)?.controller.cancel()"
              @setting="(key, value) => remotes.get(row.id)?.controller.setSetting(key, value)"
              @point-size="setRemotePointSize(row, $event)"
              @opacity="setRemoteOpacity(row, $event)"
              @colormap="setRemoteColormap(row, $event)"
              @outline="setRemoteOutline(row, $event)"
            />
          </ul>
        </section>
      </template>
    </aside>
    <ShareControls
      v-if="status === 'ready'"
      :link="shareLink"
      :peers="sharePeers"
      :active="shareActive"
      @start="startSharing"
      @stop="stopSharing"
      @select="selectView"
    />
    <div v-if="status === 'loading'" class="overlay">Loading surfaces…</div>
    <div v-else-if="status === 'missing'" class="overlay">
      Drop a dataset folder here, or
      <button type="button" class="reset" @click="emit('browse')">Browse…</button>
    </div>
    <div v-else-if="status === 'error'" class="overlay error">Failed to load scene: {{ errorMessage }}</div>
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
  background: rgba(0, 0, 0, 0.6);
  pointer-events: none;
}

.overlay.error {
  color: #f88;
}

.panel {
  position: absolute;
  top: 0.75rem;
  left: 0.75rem;
  width: 17rem;
  max-height: calc(100% - 1.5rem);
  overflow-y: auto;
  padding: 0.6rem 0.8rem;
  border-radius: 6px;
  background: rgba(20, 20, 24, 0.85);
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
  color: #9cf;
  cursor: pointer;
  padding: 0;
  font: inherit;
}

.datum-warning {
  margin: 0;
  color: #fc6;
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
  border: 1px solid rgba(255, 255, 255, 0.4);
}

.remote {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  border-top: 1px solid rgba(255, 255, 255, 0.2);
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
  border: 1px solid rgba(255, 255, 255, 0.2);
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
  border: 1px solid rgba(255, 255, 255, 0.3);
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

code {
  font-family: ui-monospace, monospace;
}
</style>
