<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { EngineStatus, SceneEngine } from '../scene/engine';
import type { Point2 } from '@data-exp-lab/core';
import { clampToCanvas, fitFrame, layersAt, mapArea, scaleBarLength, type LayerExtent, type MapFrame, type ViewOutline } from '../scene/minimap';
import type { LayerKind } from '@data-exp-lab/layers';

const props = defineProps<{ engine: SceneEngine | null; status: EngineStatus; open: boolean }>();
const emit = defineEmits<{ 'update:open': [open: boolean] }>();
const open = computed(() => props.open);

const WIDTH = 220;
const HEIGHT = 170;
/** The map above a strip for the scale bar. */
const MAP_HEIGHT = HEIGHT - 16;
const KIND_COLORS: Record<LayerKind, string> = {
  surface: '#4f9d69',
  image: '#c98a2b',
  lines: '#4a86d0',
  points: '#9a63cf',
  hole: '#e0473d',
  mesh: '#b8a98c',
};

const canvas = ref<HTMLCanvasElement | null>(null);
const extents = ref<LayerExtent[]>([]);
const outline = ref<ViewOutline | null>(null);
const hover = ref('');
let frame: MapFrame | null = null;

// Extents change only with the layers or their visibility; the view changes with every move.
watch(
  () => [props.engine, props.status.layers, open.value] as const,
  ([engine]) => {
    extents.value = engine?.layerExtents() ?? [];
  },
  { immediate: true },
);

let unsubscribe: (() => void) | null = null;
watch(
  () => [props.engine, open.value] as const,
  ([engine, isOpen]) => {
    unsubscribe?.();
    unsubscribe = null;
    if (!engine || !isOpen) return;
    unsubscribe = engine.onCamera(() => {
      // Visibility is in the document, not the status, so it is read again with the view.
      extents.value = engine.layerExtents();
      outline.value = engine.viewOutline();
    });
  },
  { immediate: true },
);
onBeforeUnmount(() => unsubscribe?.());

const unitMeters = computed(() => props.engine?.sceneTransform?.linearUnitMeters ?? null);

function cssVar(el: Element, name: string, fallback: string): string {
  return getComputedStyle(el).getPropertyValue(name).trim() || fallback;
}

function draw(): void {
  const el = canvas.value;
  const ctx = el?.getContext('2d');
  if (!el || !ctx) return;
  const ratio = window.devicePixelRatio || 1;
  if (el.width !== WIDTH * ratio) {
    el.width = WIDTH * ratio;
    el.height = HEIGHT * ratio;
  }
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, WIDTH, HEIGHT);
  const text = cssVar(el, '--zv-text', '#ddd');
  const muted = cssVar(el, '--zv-muted', '#888');

  const view = outline.value;
  const area = mapArea(extents.value);
  frame = area ? fitFrame(area, WIDTH, MAP_HEIGHT) : null;
  if (!frame) return;
  const f = frame;
  const at = (p: Point2) => f.toCanvas(p);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, WIDTH, MAP_HEIGHT);
  ctx.clip();

  for (const layer of extents.value) {
    const color = KIND_COLORS[layer.kind];
    const [x0, y0] = at([layer.box[0], layer.box[3]]);
    const [x1, y1] = at([layer.box[1], layer.box[2]]);
    ctx.globalAlpha = layer.visible ? 1 : 0.45;
    if (layer.line) {
      const points = layer.line.map(at);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      points.forEach((p, i) => (i === 0 ? ctx.moveTo(...p) : ctx.lineTo(...p)));
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(...points[0], layer.visible ? 1.8 : 1.2, 0, 2 * Math.PI);
      ctx.fill();
      continue;
    }
    if (layer.box[0] === layer.box[1] && layer.box[2] === layer.box[3]) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x0, y0, layer.visible ? 1.8 : 1.2, 0, 2 * Math.PI);
      ctx.fill();
      continue;
    }
    const cov = layer.coverage;
    if (cov) {
      // Cells are drawn a little large so that neighbours meet without seams.
      const cw = (x1 - x0) / cov.nx;
      const ch = (y1 - y0) / cov.ny;
      ctx.fillStyle = color;
      ctx.globalAlpha = layer.visible ? 0.35 : 0.12;
      for (let j = 0; j < cov.ny; j++) {
        for (let i = 0; i < cov.nx; i++) {
          if (cov.cells[j * cov.nx + i]) ctx.fillRect(x0 + i * cw, y1 - (j + 1) * ch, cw + 0.5, ch + 0.5);
        }
      }
      ctx.globalAlpha = 1;
      continue;
    }
    ctx.setLineDash(layer.visible ? [] : [3, 3]);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.25;
    if (layer.visible && layer.kind !== 'lines') {
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.14;
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      ctx.globalAlpha = 1;
    }
    ctx.strokeRect(x0 + 0.5, y0 + 0.5, Math.max(x1 - x0 - 1, 1), Math.max(y1 - y0 - 1, 1));
  }
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);

  if (view) {
    if (view.polygon.length >= 3) {
      ctx.beginPath();
      view.polygon.forEach((p, i) => (i === 0 ? ctx.moveTo(...at(p)) : ctx.lineTo(...at(p))));
      ctx.closePath();
      ctx.fillStyle = text;
      ctx.globalAlpha = 0.15;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = text;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    // A camera off the map is pinned to its edge, hollow.
    const { point: [ex, ey], inside } = clampToCanvas(at(view.eye), WIDTH, MAP_HEIGHT, 8);
    const h = (view.heading * Math.PI) / 180;
    ctx.save();
    ctx.translate(ex, ey);
    ctx.rotate(h);
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(4.5, 5);
    ctx.lineTo(0, 2.5);
    ctx.lineTo(-4.5, 5);
    ctx.closePath();
    ctx.lineWidth = 1;
    if (inside) {
      ctx.fillStyle = '#e0473d';
      ctx.strokeStyle = cssVar(el, '--zv-panel-bg', '#222');
      ctx.fill();
    } else {
      ctx.strokeStyle = '#e0473d';
    }
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();

  // Scale bar, bottom left, in metres or kilometres when the unit is known.
  const metres = unitMeters.value;
  const maxScene = (WIDTH * 0.35) * f.scale;
  const length = metres ? scaleBarLength(maxScene * metres) / metres : scaleBarLength(maxScene);
  if (length > 0) {
    const px = length / f.scale;
    ctx.strokeStyle = muted;
    ctx.fillStyle = muted;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(8, HEIGHT - 12);
    ctx.lineTo(8, HEIGHT - 8);
    ctx.lineTo(8 + px, HEIGHT - 8);
    ctx.lineTo(8 + px, HEIGHT - 12);
    ctx.stroke();
    ctx.font = '10px system-ui, sans-serif';
    const label = metres
      ? length * metres >= 1000
        ? `${(length * metres) / 1000} km`
        : `${length * metres} m`
      : `${length} units`;
    ctx.fillText(label, 12 + px, HEIGHT - 7);
  }
  ctx.fillStyle = muted;
  ctx.font = '10px system-ui, sans-serif';
  ctx.fillText('N', WIDTH - 12, 12);
}

watch([extents, outline, open, canvas], () => requestAnimationFrame(draw), { flush: 'post' });

function scenePoint(e: MouseEvent): Point2 | null {
  const el = canvas.value;
  if (!el || !frame) return null;
  const r = el.getBoundingClientRect();
  return frame.toScene([((e.clientX - r.left) * WIDTH) / r.width, ((e.clientY - r.top) * HEIGHT) / r.height]);
}

function onClick(e: MouseEvent): void {
  const p = scenePoint(e);
  if (p) props.engine?.centerOn(p[0], p[1]);
}

function onMove(e: MouseEvent): void {
  const p = scenePoint(e);
  hover.value = p && frame ? layersAt(extents.value, p, 4 * frame.scale).map((l) => l.label).slice(0, 4).join(', ') : '';
}
</script>

<template>
  <div class="minimap" :class="{ open }">
    <button type="button" class="toggle" :aria-expanded="open" :title="open ? 'Hide the map' : 'Show a map of the layers'" @click="emit('update:open', !open)">
      {{ open ? 'Map ▾' : 'Map ▸' }}
    </button>
    <template v-if="open">
      <canvas
        ref="canvas"
        :style="{ width: `${WIDTH}px`, height: `${HEIGHT}px` }"
        aria-label="Map of the layers' footprints and the view. Click to move there."
        @click="onClick"
        @mousemove="onMove"
        @mouseleave="hover = ''"
      ></canvas>
      <div class="hover">{{ hover || (extents.length ? 'Click to look there' : 'No layers with data') }}</div>
    </template>
  </div>
</template>

<style scoped>
.minimap {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 0.25rem;
  font: 12px system-ui, sans-serif;
  color: var(--zv-text);
}
.minimap.open {
  padding: 0.35rem;
  background: var(--zv-panel-bg);
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
}
.toggle {
  font: inherit;
  color: inherit;
  background: var(--zv-panel-bg);
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
  padding: 2px 6px;
  cursor: pointer;
}
.open .toggle {
  border: none;
  padding: 0 2px;
}
canvas {
  display: block;
  cursor: crosshair;
}
.hover {
  align-self: stretch;
  min-height: 1.2em;
  color: var(--zv-muted);
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 220px;
}
</style>
