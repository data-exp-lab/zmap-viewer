<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import '@kitware/vtk.js/Rendering/Profiles/Geometry';
import vtkGenericRenderWindow from '@kitware/vtk.js/Rendering/Misc/GenericRenderWindow';
import vtkAxesActor from '@kitware/vtk.js/Rendering/Core/AxesActor';
import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper';
import vtkCubeSource from '@kitware/vtk.js/Filters/Sources/CubeSource';
import type { vtkInteractorStyle } from '@kitware/vtk.js/Rendering/Core/InteractorStyle';
import { buildElevationLut, cssGradient } from '@data-exp-lab/layers/vtk';
import { formatFeet } from '@data-exp-lab/layers';
import type { CameraState } from '@data-exp-lab/navigation';
import type { ViewerDocument } from '../model/document';
import { ShareGuest, type DatasetInfo } from '../sync/session';
import type { RoomKey } from '../sync/transport';
import { trysteroTransport } from '../sync/trysteroTransport';
import { BACKGROUNDS, type Theme, type ThemeChoice } from '../theme';
import '../theme.css';
import { useTheme } from './useTheme';

const props = withDefaults(defineProps<{ roomKey: RoomKey; themeChoice?: ThemeChoice }>(), { themeChoice: 'auto' });
const theme = useTheme(() => props.themeChoice);
const BOX_COLORS: Record<Theme, [number, number, number]> = { dark: [0.6, 0.6, 0.65], light: [0.3, 0.3, 0.36] };

const NAME_KEY = 'zmap-share-name';

const container = ref<HTMLDivElement | null>(null);
const doc = shallowRef<ViewerDocument | null>(null);
const info = shallowRef<DatasetInfo | null>(null);

/** What the panel shows: the primary's settings joined with the dataset's names and colors. */
const params = computed(() => {
  const d = doc.value;
  const i = info.value;
  if (!d || !i) return null;
  const ve = d.scene.verticalExaggeration;
  return {
    verticalExaggeration: ve,
    colorMode: d.scene.colorMode,
    colormap: d.scene.colormap,
    zRange: i.legend,
    domainBox: [i.extent[0], i.extent[1], i.extent[2] * ve] as const,
    surfaces: i.surfaces.flatMap((s) => {
      const settings = d.layers[s.id];
      return settings?.kind === 'surface' ? [{ ...s, visible: settings.visible, opacity: settings.opacity }] : [];
    }),
  };
});
const connected = ref(false);
const sheetOpen = ref(false);
const name = ref(localStorage.getItem(NAME_KEY) ?? `Viewer ${Math.floor(100 + Math.random() * 900)}`);

let grw: vtkGenericRenderWindow | null = null;
let guest: ShareGuest | null = null;
let cube: ReturnType<typeof vtkCubeSource.newInstance> | null = null;
let resizeObserver: ResizeObserver | null = null;
const subscriptions: { unsubscribe(): void }[] = [];
/** The primary's view is adopted only until this follower moves the camera. */
let moved = false;

const legendGradient = computed(() => {
  const p = params.value;
  if (!p || p.colorMode !== 'elevation') return '';
  const lut = buildElevationLut(p.zRange[0], p.zRange[1], p.colormap);
  const gradient = cssGradient(lut, ...p.zRange);
  lut.delete();
  return gradient;
});

function getCamera(): CameraState | null {
  const camera = grw?.getRenderer().getActiveCamera();
  if (!camera) return null;
  return {
    position: camera.getPosition(),
    focalPoint: camera.getFocalPoint(),
    viewUp: camera.getViewUp(),
    viewAngle: camera.getViewAngle(),
    parallel: camera.getParallelProjection(),
    parallelScale: camera.getParallelScale(),
  };
}

function setCamera(c: CameraState): void {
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
  grw.getRenderWindow().render();
}

function sendCamera(): void {
  const c = getCamera();
  if (c) guest?.sendCamera(c);
}

watch(params, (p) => {
  if (!p || !cube || !grw) return;
  const [hx, hy, hz] = p.domainBox;
  cube.set({ xLength: 2 * hx, yLength: 2 * hy, zLength: Math.max(2 * hz, 1e-3) });
  grw.getRenderer().resetCameraClippingRange();
  grw.getRenderWindow().render();
});

watch(name, (n) => {
  localStorage.setItem(NAME_KEY, n);
  guest?.setName(n);
});

let boxActor: vtkActor | null = null;
watch(theme, (t) => {
  if (!grw) return;
  grw.getRenderer().setBackground(...BACKGROUNDS[t]);
  boxActor?.getProperty().setColor(...BOX_COLORS[t]);
  grw.getRenderWindow().render();
});

onMounted(() => {
  if (!container.value) return;
  grw = vtkGenericRenderWindow.newInstance({ background: BACKGROUNDS[theme.value], listenWindowResize: false });
  grw.setContainer(container.value);
  grw.resize();
  resizeObserver = new ResizeObserver(() => grw?.resize());
  resizeObserver.observe(container.value);
  const renderer = grw.getRenderer();

  const axes = vtkAxesActor.newInstance();
  // Arrows start at the origin rather than being centered on it.
  axes.setConfig({ ...axes.getConfig(), recenter: false });
  axes.setYAxisColor([40, 200, 60]);
  axes.setZAxisColor([60, 120, 255]);
  axes.setScale(0.35, 0.35, 0.35);
  renderer.addActor(axes);

  cube = vtkCubeSource.newInstance({ xLength: 1.2, yLength: 1.6, zLength: 0.2 });
  const boxMapper = vtkMapper.newInstance();
  boxMapper.setInputConnection(cube.getOutputPort());
  const box = vtkActor.newInstance();
  box.setMapper(boxMapper);
  box.getProperty().setRepresentation(1);
  box.getProperty().setColor(...BOX_COLORS[theme.value]);
  box.getProperty().setLighting(false);
  box.getProperty().setOpacity(0.6);
  renderer.addActor(box);
  boxActor = box;

  setCamera({ position: [2, -2, 1.6], focalPoint: [0, 0, 0], viewUp: [0, 0, 1], viewAngle: 30, parallel: false, parallelScale: 1 });

  const style = grw.getInteractor().getInteractorStyle() as vtkInteractorStyle;
  subscriptions.push(
    style.onStartInteractionEvent(() => {
      moved = true;
    }),
    style.onInteractionEvent(sendCamera),
    style.onEndInteractionEvent(sendCamera),
  );

  guest = new ShareGuest(trysteroTransport(props.roomKey), {
    name: name.value,
    onDocument: (d) => {
      doc.value = d;
    },
    onInfo: (i) => {
      info.value = i;
    },
    onPrimaryCamera: (c) => {
      if (moved) return;
      setCamera(c);
      sendCamera();
    },
    onConnected: (c) => {
      connected.value = c;
      if (c) sendCamera();
    },
  });
});

onBeforeUnmount(() => {
  guest?.close();
  guest = null;
  resizeObserver?.disconnect();
  for (const s of subscriptions) s.unsubscribe();
  grw?.delete();
  grw = null;
});
</script>

<template>
  <div class="follower" :data-theme="theme">
    <div ref="container" class="viewport"></div>
    <div class="status" :class="{ live: connected }">
      <span class="dot"></span>{{ connected ? 'Connected' : 'Waiting for the presenter…' }}
    </div>
    <section class="sheet" :class="{ open: sheetOpen }">
      <button type="button" class="handle" @click="sheetOpen = !sheetOpen">
        {{ sheetOpen ? 'Hide details' : 'Scene details' }}
      </button>
      <div v-if="sheetOpen" class="sheet-body">
        <label class="name">
          <span>Your name</span>
          <input v-model.lazy="name" type="text" maxlength="32" />
        </label>
        <template v-if="params">
          <dl>
            <dt>Vertical exaggeration</dt>
            <dd>{{ params.verticalExaggeration }}×</dd>
            <dt>Coloring</dt>
            <dd>{{ params.colorMode === 'elevation' ? `Elevation (${params.colormap})` : 'Unit color' }}</dd>
          </dl>
          <div v-if="legendGradient" class="legend">
            <span>{{ formatFeet(params.zRange[0]) }}</span>
            <div class="legend-bar" :style="{ background: legendGradient.replace('to top', 'to right') }"></div>
            <span>{{ formatFeet(params.zRange[1]) }}</span>
          </div>
          <ul class="surfaces">
            <li v-for="s in params.surfaces" :key="s.id" :class="{ hidden: !s.visible }">
              <span class="swatch" :style="{ background: s.color, opacity: s.visible ? Math.max(s.opacity, 0.15) : 0.15 }"></span>
              <span class="label">{{ s.label }}</span>
              <span class="opacity">{{ s.visible ? `${Math.round(s.opacity * 100)}%` : 'hidden' }}</span>
            </li>
          </ul>
        </template>
        <p v-else class="muted">No scene details yet.</p>
        <p class="muted">Drag to turn, pinch to zoom. Red, green and blue are east, north and up.</p>
      </div>
    </section>
  </div>
</template>

<style scoped>
.follower {
  position: relative;
  width: 100vw;
  height: 100dvh;
  overflow: hidden;
}
.viewport {
  position: absolute;
  inset: 0;
  touch-action: none;
}
.status {
  position: absolute;
  top: 0.6rem;
  left: 50%;
  transform: translateX(-50%);
  padding: 0.25rem 0.7rem;
  border-radius: 999px;
  background: var(--zv-panel-bg);
  font-size: 0.8rem;
  display: flex;
  align-items: center;
  gap: 0.4rem;
}
.status .dot {
  width: 0.5rem;
  height: 0.5rem;
  border-radius: 50%;
  background: #fc6;
}
.status.live .dot {
  background: #6d6;
}
.sheet {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  max-height: 60dvh;
  display: flex;
  flex-direction: column;
  background: var(--zv-panel-bg);
  border-radius: 10px 10px 0 0;
  font-size: 0.9rem;
}
.handle {
  padding: 0.6rem;
  background: none;
  border: none;
  color: var(--zv-link);
  font: inherit;
}
.sheet-body {
  overflow-y: auto;
  padding: 0 1rem 1rem;
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
}
.name {
  display: flex;
  gap: 0.5rem;
  align-items: center;
}
.name input {
  flex: 1;
  min-width: 0;
  font: inherit;
}
dl {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 0.2rem 0.8rem;
  margin: 0;
}
dt {
  color: var(--zv-muted);
}
dd {
  margin: 0;
}
.legend {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-variant-numeric: tabular-nums;
  font-size: 0.8rem;
}
.legend-bar {
  flex: 1;
  height: 0.7rem;
  border-radius: 2px;
}
.surfaces {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}
.surfaces li {
  display: grid;
  grid-template-columns: auto 1fr auto;
  gap: 0.5rem;
  align-items: center;
}
.surfaces li.hidden .label {
  color: var(--zv-muted);
}
.swatch {
  width: 0.8rem;
  height: 0.8rem;
  border-radius: 2px;
}
.label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.opacity,
.muted {
  color: var(--zv-muted);
  font-size: 0.8rem;
  margin: 0;
}
</style>
