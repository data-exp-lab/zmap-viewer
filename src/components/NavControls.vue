<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import type { Orientation } from '../model/navigation';
import type { EngineStatus, NavigationMode, SceneEngine } from '../scene/engine';
import Minimap from './Minimap.vue';
import { readSettings, SpaceMouse, webHid, ZERO_AXES, type Axes, type SpaceMouseSettings } from '../scene/spacemouse';

const props = defineProps<{ engine: SceneEngine | null; mode: NavigationMode; status: EngineStatus | null }>();
const emit = defineEmits<{ 'update:mode': [mode: NavigationMode] }>();

const view = ref<Orientation>({ heading: 0, pitch: 45 });
const helpOpen = ref(false);
let unsubscribe: (() => void) | null = null;

watch(
  () => props.engine,
  (engine) => {
    unsubscribe?.();
    unsubscribe = engine?.onCamera((o) => (view.value = o)) ?? null;
  },
  { immediate: true },
);
onBeforeUnmount(() => unsubscribe?.());

const SETTINGS_KEY = 'zmap-viewer:spacemouse';
const hidAvailable = webHid() !== null;
const device = new SpaceMouse();
const deviceName = ref<string | null>(null);
const deviceOpen = ref(false);
const deviceError = ref('');
const axes = ref<Axes>({ ...ZERO_AXES });
const settings = ref<SpaceMouseSettings>(loadSettings());

function loadSettings(): SpaceMouseSettings {
  try {
    return readSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null'));
  } catch {
    return readSettings(null);
  }
}
watch(
  settings,
  (s) => {
    device.settings = s;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  },
  { deep: true, immediate: true },
);

device.onRates = (r) => props.engine?.navigator.setRates('spacemouse', r);
device.onConnection = (name) => (deviceName.value = name);
let lastAxes = 0;
device.onAxes = (a) => {
  // The readout need not update at the device's report rate.
  const now = performance.now();
  if (deviceOpen.value && now - lastAxes > 100) {
    lastAxes = now;
    axes.value = { ...a };
  }
};
// Left button: face north. Right button (Fit, on most models): reset the camera.
device.onButton = (b) => {
  if (b === 0) void props.engine?.orient(0);
  else if (b === 1) props.engine?.resetCamera();
};
if (hidAvailable) void device.reconnect().catch(() => undefined);
onBeforeUnmount(() => void device.disconnect());

async function connectDevice(): Promise<void> {
  deviceError.value = '';
  try {
    if (!(await device.request())) deviceError.value = 'No device chosen.';
  } catch (err) {
    deviceError.value = err instanceof Error ? err.message : String(err);
  }
}

const INVERTIBLE = [
  ['forward', 'Push / pull'],
  ['right', 'Slide sideways'],
  ['up', 'Lift / press'],
  ['turn', 'Twist'],
  ['tilt', 'Tilt'],
] as const;

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const compassWord = (h: number) => COMPASS[Math.round(h / 45) % 8];
</script>

<template>
  <div class="nav-controls">
    <button
      type="button"
      class="compass"
      :title="`Facing ${compassWord(view.heading)} (${Math.round(view.heading) % 360}°). Click to face north.`"
      :aria-label="`Facing ${Math.round(view.heading) % 360} degrees; face north`"
      @click="void engine?.orient(0)"
    >
      <svg viewBox="-20 -20 40 40" aria-hidden="true">
        <circle r="18" class="ring" />
        <g :transform="`rotate(${-view.heading})`">
          <path d="M0 -15 L4 0 L-4 0 Z" class="north" />
          <path d="M0 15 L4 0 L-4 0 Z" class="south" />
        </g>
      </svg>
    </button>
    <div class="tilt" :title="`Looking ${view.pitch >= 0 ? 'down' : 'up'} ${Math.abs(Math.round(view.pitch))}°`">
      <button type="button" title="Look straight down" @click="void engine?.orient(undefined, 90)">⤓</button>
      <span class="pitch">{{ Math.round(view.pitch) }}°</span>
      <button type="button" title="Tilt to an oblique view" @click="void engine?.orient(undefined, 35)">◢</button>
    </div>
    <button
      type="button"
      class="mode"
      :aria-pressed="mode === 'trackball'"
      :title="mode === 'map' ? 'Map navigation: the ground stays level. Click for free rotation.' : 'Free rotation (trackball). Click for map navigation.'"
      @click="emit('update:mode', mode === 'map' ? 'trackball' : 'map')"
    >
      {{ mode === 'map' ? 'Map' : 'Free' }}
    </button>
    <button
      v-if="hidAvailable && mode === 'map'"
      type="button"
      class="device-toggle"
      :aria-expanded="deviceOpen"
      :title="deviceName ? `SpaceMouse: ${deviceName}` : 'Connect a SpaceMouse'"
      @click="deviceOpen = !deviceOpen"
    >
      {{ deviceName ? '3D mouse ●' : '3D mouse' }}
    </button>
    <div v-if="deviceOpen && hidAvailable" class="device">
      <template v-if="deviceName">
        <div class="device-name">{{ deviceName }}</div>
        <label>
          Speed
          <input v-model.number="settings.sensitivity" type="range" min="0.2" max="3" step="0.1" />
        </label>
        <fieldset>
          <legend>Reverse</legend>
          <label v-for="[key, label] in INVERTIBLE" :key="key">
            <input v-model="settings.invert[key]" type="checkbox" />
            {{ label }}
          </label>
        </fieldset>
        <div class="axes" title="Raw device values; report these if a direction feels wrong">
          <span v-for="(v, k) in axes" :key="k">{{ k }} {{ v }}</span>
        </div>
        <button type="button" @click="device.disconnect()">Disconnect</button>
      </template>
      <template v-else>
        <button type="button" @click="connectDevice">Connect…</button>
        <p class="hint">Push to fly, twist to turn, tilt to look up or down; hold Shift to fly faster. Left button faces north; right button resets.</p>
      </template>
      <p v-if="deviceError" class="error">{{ deviceError }}</p>
    </div>
    <button type="button" class="help-toggle" :aria-expanded="helpOpen" title="How to move" @click="helpOpen = !helpOpen">?</button>
    <dl v-if="helpOpen" class="help">
      <template v-if="mode === 'map'">
        <dt>Drag</dt>
        <dd>Move the ground</dd>
        <dt>Right-drag, Ctrl-drag</dt>
        <dd>Orbit the point under the cursor</dd>
        <dt>Middle-drag, Shift-drag</dt>
        <dd>Look around</dd>
        <dt>Wheel</dt>
        <dd>Zoom toward the cursor</dd>
        <dt>Double-click</dt>
        <dd>Fly toward a point</dd>
        <dt>W A S D, Q E</dt>
        <dd>Fly; hold Shift for faster</dd>
        <dt>Arrows</dt>
        <dd>Turn and tilt</dd>
        <dt>Two fingers</dt>
        <dd>Pinch, twist, tilt</dd>
      </template>
      <template v-else>
        <dt>Drag</dt>
        <dd>Rotate</dd>
        <dt>Shift-drag</dt>
        <dd>Pan</dd>
        <dt>Wheel</dt>
        <dd>Zoom</dd>
      </template>
    </dl>
    <Minimap v-if="status" :engine="engine" :status="status" />
  </div>
</template>

<style scoped>
.nav-controls {
  position: absolute;
  top: 0.75rem;
  right: 0.75rem;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 0.35rem;
  font: 12px system-ui, sans-serif;
  color: var(--zv-text);
}
button {
  font: inherit;
  color: inherit;
  background: var(--zv-panel-bg);
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
  cursor: pointer;
}
.compass {
  width: 44px;
  height: 44px;
  padding: 0;
  border-radius: 50%;
}
.compass svg {
  width: 100%;
  height: 100%;
}
.ring {
  fill: none;
  stroke: var(--zv-rule);
}
.north {
  fill: #e0473d;
}
.south {
  fill: var(--zv-muted);
}
.tilt {
  display: flex;
  align-items: center;
  gap: 2px;
  background: var(--zv-panel-bg);
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
}
.tilt button {
  border: none;
  background: none;
  padding: 2px 5px;
}
.pitch {
  min-width: 2.5em;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.mode,
.device-toggle,
.help-toggle {
  padding: 2px 6px;
}
.mode[aria-pressed='true'] {
  border-color: var(--zv-link);
}
.device {
  width: 15rem;
  padding: 0.5rem 0.65rem;
  background: var(--zv-panel-bg);
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}
.device label {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}
.device fieldset {
  margin: 0;
  padding: 0.2rem 0.4rem;
  border: 1px solid var(--zv-rule);
}
.device button {
  align-self: flex-start;
  padding: 2px 8px;
}
.device-name {
  font-weight: 600;
}
.axes {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  font-variant-numeric: tabular-nums;
  color: var(--zv-muted);
}
.hint {
  margin: 0;
  color: var(--zv-muted);
}
.error {
  margin: 0;
  color: var(--zv-error);
}
.help {
  margin: 0;
  padding: 0.5rem 0.65rem;
  background: var(--zv-panel-bg);
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
  display: grid;
  grid-template-columns: auto auto;
  gap: 0.2rem 0.75rem;
}
.help dt {
  color: var(--zv-muted);
}
.help dd {
  margin: 0;
}
</style>
