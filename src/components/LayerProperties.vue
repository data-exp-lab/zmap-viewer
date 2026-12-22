<script setup lang="ts">
import { CRS_CHOICES } from '../geo/crsChoices';
import { crsLabel } from '../geo/sceneCrs';
import { computed } from 'vue';
import type { LayerOrigin } from '../data/layerData';
import { coerceSetting, type RemoteSource } from '@data-exp-lab/remote';
import { HOLE_WIDTH_RANGE, LINE_WIDTH_RANGE, POINT_SIZE_RANGE, type LayerSettings, type ViewerDocument } from '../model/document';
import { categoryColors, type ColormapName, COLORMAPS, FLAT_TARGET_ID } from '@data-exp-lab/layers';
import { buildElevationLut, cssGradient } from '@data-exp-lab/layers/vtk';
import { MIXED, setOnLayers, sharedFields } from '../model/layerSelection';
import type { EngineStatus, LayerStatus } from '../scene/engine';
import MeshFilter from './MeshFilter.vue';
import RemoteControls, { type RemoteRow } from './RemoteControls.vue';
import type { PanelActions } from '../plugins/types';

/** The settings of the selected layers: all of one, or those several share. */
const props = defineProps<{
  doc: ViewerDocument;
  status: EngineStatus;
  sources: RemoteSource<object>[];
  actions: PanelActions;
}>();

const ORIGINS: Record<LayerOrigin, string> = { dataset: 'dataset', put: 'added', bundled: 'reference', remote: 'remote', fetched: 'kept fetch', derived: 'made by a modifier' };

const selected = computed(() =>
  props.doc.selectedLayers.flatMap((id) => {
    const layer = props.status.layers.find((l) => l.id === id);
    const settings = props.doc.layers[id];
    return layer && settings ? [{ layer, settings }] : [];
  }),
);
const ids = computed(() => selected.value.map((s) => s.layer.id));
const single = computed<{ layer: LayerStatus; settings: LayerSettings } | null>(() => (selected.value.length === 1 ? selected.value[0] : null));
/** Colour images (3 or 4 bands) have no colormap: their bands are their colours. */
const colourImage = computed(() => selected.value.some((s) => (s.layer.image?.bands ?? 0) > 2));

/** Selected holes, with the property each shows (its set's first unless chosen). */
const holes = computed(() =>
  selected.value.flatMap(({ layer, settings }) =>
    settings.kind === 'hole' && layer.hole ? [{ layer, status: layer.hole, property: settings.property ?? layer.hole.properties[0]?.name ?? null }] : [],
  ),
);
/** Properties the selected holes' sets have, by name, the first set's order first. */
const holeProperties = computed(() => {
  const seen = new Map<string, { name: string; type: string; shape: string }>();
  for (const h of holes.value) for (const p of h.status.properties) if (!seen.has(p.name)) seen.set(p.name, p);
  return [...seen.values()];
});
/** The one property every selected hole shows, with what it spans; null when they differ. */
const holeShown = computed(() => {
  const hs = holes.value;
  if (hs.length === 0 || hs.length !== selected.value.length) return null;
  const name = hs[0].property;
  if (name === null || hs.some((h) => h.property !== name)) return null;
  const info = hs[0].status.properties.find((p) => p.name === name);
  const summary = hs[0].status.summaries[name];
  return info && summary ? { name, numeric: info.type === 'number', summary } : null;
});
/** Holes showing categories have no colormap; the categories have their colors. */
const holeCategories = computed(() => holeShown.value && !holeShown.value.numeric);
const holeLegend = computed(() => (holeCategories.value ? [...categoryColors(holeShown.value!.summary.categories)] : []));

/** Channels every selected layer has, when all are point layers with channels: what they can be colored by. */
const pointChannels = computed(() => {
  const all = selected.value.map((s) => s.layer.points?.channels);
  if (all.length === 0 || all.some((c) => !c)) return [];
  return all[0]!.filter((c) => all.every((cs) => cs!.some((o) => o.name === c.name && o.type === c.type)));
});
/** What the selected point layers are colored by, when they agree: a channel, elevation (null), or undefined. */
const pointsColoredBy = computed(() => {
  const by = selected.value.map((s) => (s.settings.kind === 'points' ? (s.layer.points?.coloredBy ?? null) : undefined));
  return by.length && by.every((b) => b === by[0]) ? by[0] : undefined;
});
const pointsChannel = computed(() => pointChannels.value.find((c) => c.name === pointsColoredBy.value) ?? null);
const anyPoints = computed(() => selected.value.some((s) => s.settings.kind === 'points'));
/** Point layers set a range only for a numeric channel, and categories have no colormap. */
/** Every selected layer is a single one-band image, which can be drawn at its own values as heights. */
const heightable = computed(() => selected.value.every((s) => s.settings.kind === 'image' && s.layer.image && !s.layer.image.tiled && s.layer.image.bands <= 2));
/** The selected images' height setting: null (draped), one setting they share, or mixed. */
const heightField = computed(() => fields.value.find((f) => f.key === 'height'));
const heightOn = computed(() => heightField.value !== undefined && heightField.value.value !== null && !mixed(heightField.value.value));
function setHeight(on: boolean): void {
  setAll('height', on ? { scale: 1, offset: 0 } : null);
}
function setHeightPart(key: 'scale' | 'offset', text: string): void {
  const h = heightField.value?.value as { scale: number; offset: number } | null | undefined;
  const v = Number(text);
  if (!h || text.trim() === '' || !Number.isFinite(v) || (key === 'scale' && v === 0)) return;
  setAll('height', { ...h, [key]: v });
}

/** Every selected layer is a hole placed from projected x and y, so it can be placed in another coordinate system. */
const placeable = computed(() => holes.value.length > 0 && holes.value.length === selected.value.length && holes.value.every((h) => h.status.projected));
/** The selected holes' sets' own coordinate systems, when they agree. */
const setCrs = computed(() => {
  const all = new Set(holes.value.map((h) => h.status.crs ?? null));
  return all.size === 1 ? [...all][0] : undefined;
});
/** Blank goes back to the set's own. */
function setCrsText(text: string): void {
  const v = text.trim();
  setAll('crs', v === '' ? null : v);
}

const pointsHide = (key: string): boolean => {
  if (!anyPoints.value) return false;
  if (key === 'colorBy') return pointChannels.value.length === 0;
  if (key === 'range') return pointsChannel.value?.type !== 'number';
  if (key === 'colormap') return pointsChannel.value?.type === 'category';
  return false;
};
const pointsCategories = computed(() => (pointsChannel.value?.type === 'category' ? [...categoryColors(pointsChannel.value.categories ?? [])] : []));

/** The selected mesh layers, with what their engine status says of them once their data is in. */
const meshes = computed(() => selected.value.flatMap(({ layer, settings }) => (settings.kind === 'mesh' ? [{ layer, settings }] : [])));
const allMeshes = computed(() => meshes.value.length > 0 && meshes.value.length === selected.value.length);
/** The columns every selected mesh layer's table has. */
const meshColumns = computed(() => {
  const [first, ...rest] = meshes.value.map((m) => m.layer.mesh?.columns ?? []);
  return (first ?? []).filter((c) => rest.every((cs) => cs.some((o) => o.name === c.name && o.type === c.type)));
});
const meshMode = computed(() => {
  const modes = new Set(meshes.value.map((m) => m.settings.colorMode));
  return modes.size === 1 ? [...modes][0] : null;
});
const meshColumn = computed(() => {
  const names = new Set(meshes.value.map((m) => m.settings.property));
  return meshMode.value === 'property' && names.size === 1 ? (meshColumns.value.find((c) => c.name === [...names][0]) ?? null) : null;
});
/** Mesh layers colored by one color have no colormap, and those colored by a category no range. */
const meshHide = (key: string): boolean => {
  if (meshes.value.length === 0) return false;
  if (!allMeshes.value) return key === 'property';
  const mode = meshMode.value;
  if (mode === null) return key === 'color' || key === 'property' || key === 'colormap' || key === 'range';
  if (key === 'color') return mode !== 'color';
  if (key === 'property') return mode !== 'property';
  if (key === 'colormap' || key === 'range') return mode === 'color' || (mode === 'property' && meshColumn.value?.type !== 'number');
  return false;
};
const meshCategories = computed(() => {
  const s = single.value;
  return s?.settings.kind === 'mesh' && s.settings.colorMode === 'property' ? (s.layer.mesh?.categories ?? []) : [];
});
function setMeshColoring(key: 'colorMode' | 'property', value: string | null): void {
  setAll(key, value);
  setAll('range', null);
}

const fields = computed(() => {
  const out = sharedFields(selected.value.map((s) => s.settings)).filter(
    (f) =>
      !((colourImage.value || holeCategories.value) && (f.key === 'colormap' || f.key === 'range')) &&
      !pointsHide(f.key) &&
      !meshHide(f.key) &&
      !(f.key === 'height' && !heightable.value) &&
      !(f.key === 'crs' && !placeable.value),
  );
  // What the colors follow comes before how: a point layer's channel before its colormap.
  const by = out.findIndex((f) => f.key === 'colorBy');
  const map = out.findIndex((f) => f.key === 'colormap');
  if (by > map && map >= 0) out.splice(map, 0, ...out.splice(by, 1));
  // A mesh's color mode comes before the color, the property or the colormap it picks between.
  const mode = out.findIndex((f) => f.key === 'colorMode');
  const color = out.findIndex((f) => f.key === 'color');
  if (mode > color && color >= 0) out.splice(color, 0, ...out.splice(mode, 1));
  return out;
});
const holeIds = computed(() => holes.value.map((h) => h.layer.id));
/** Every hole of the sets the selected holes belong to. */
const setHoles = computed(() => {
  const sets = new Set(holes.value.map((h) => h.layer.group?.id));
  return props.status.layers.filter((l) => l.kind === 'hole' && sets.has(l.group?.id));
});
/** Shows the selected holes and hides the rest of their sets: the holes on their own. */
function isolate(): void {
  const picked = new Set(holeIds.value);
  props.actions.apply(setHoles.value.map((l) => ({ path: ['layers', l.id, 'visible'], value: picked.has(l.id) })));
}
function showAllHoles(): void {
  props.actions.apply(setOnLayers(setHoles.value.map((l) => l.id), 'visible', true));
}

/** The one selected mesh layer whose data is in, with its filter. */
const filtered = computed(() => {
  const s = single.value;
  return s?.settings.kind === 'mesh' && s.layer.mesh ? { id: s.layer.id, mesh: s.layer.mesh, filter: s.settings.filter } : null;
});

const widthRange = computed(() => (holes.value.length === selected.value.length ? HOLE_WIDTH_RANGE : LINE_WIDTH_RANGE));

const title = computed(() => single.value?.layer.label ?? `${selected.value.length} layers`);
const subtitle = computed(() => {
  if (single.value) return `${single.value.layer.kind} · ${ORIGINS[single.value.layer.origin]}`;
  const kinds = [...new Set(selected.value.map((s) => s.layer.kind))];
  return kinds.length === 1 ? `${kinds[0]} layers` : 'mixed kinds: their shared settings';
});

const LABELS: Record<string, string> = {
  visible: 'Shown',
  opacity: 'Opacity',
  pointSize: 'Point size',
  colormap: 'Colormap',
  color: 'Color',
  width: 'Width',
  drapeTarget: 'Drape on',
  property: 'Shows',
  collar: 'Collar from',
  colorBy: 'Color by',
  colorMode: 'Color by',
};

function setAll(key: string, value: unknown): void {
  props.actions.apply(setOnLayers(ids.value, key, value));
}

const mixed = (v: unknown): v is typeof MIXED => v === MIXED;
const el = (e: Event) => e.target as HTMLInputElement;
/** Surfaces a layer can be draped on; not draped, it lies flat at the top of the data. */
const surfaceTargets = computed(() => props.status.drapeTargets.filter((t) => t.id !== FLAT_TARGET_ID));
const draped = (v: unknown): boolean => typeof v === 'string' && v !== FLAT_TARGET_ID;
const drapeField = computed(() => fields.value.find((f) => f.key === 'drapeTarget'));
/** Blank is the top of the data; negative is below datum, as in the grids. */
function setElevation(text: string): void {
  const v = text.trim() === '' ? null : Number(text);
  if (v === null || Number.isFinite(v)) setAll('elevation', v);
}
function setDraped(on: boolean): void {
  setAll('drapeTarget', on ? (surfaceTargets.value[0]?.id ?? null) : null);
}

/** Values compactly: 4 significant digits, no trailing zeros. */
const formatValue = (v: number): string => String(Number(v.toPrecision(4)));

/** A point channel's own range (its 2nd to 98th percentile), as the engine last drew it. */
const channelRange = computed(() => {
  const s = single.value;
  return s?.settings.kind === 'points' && s.settings.range === null && pointsChannel.value?.type === 'number' ? (s.layer.points?.legend?.range ?? null) : null;
});
/** A mesh layer's own range, as the engine last drew it: its elevations, or its property's 2nd to 98th percentile. */
const meshRange = computed(() => {
  const s = single.value;
  if (s?.settings.kind !== 'mesh' || s.settings.range !== null) return null;
  return s.layer.mesh?.legend?.range ?? (s.settings.colorMode === 'elevation' ? (s.layer.mesh?.zRange ?? null) : null);
});
/** One image's own value range, shown where its range is left to the image. */
const ownRange = computed(
  () =>
    single.value?.layer.image?.valueRange ??
    (holeShown.value?.numeric ? holeShown.value.summary.range : null) ??
    channelRange.value ??
    pointsChannel.value?.range ??
    meshRange.value ??
    null,
);

/** Sets the range's low (0) or high (1) end; the other end, if unset, starts from the image's own. */
function setRangeEnd(end: 0 | 1, text: string, current: unknown): void {
  const set = Array.isArray(current) ? (current as [number, number]) : null;
  if (text.trim() === '') {
    // Clearing either end hands the range back to the image.
    setAll('range', null);
    return;
  }
  const v = Number(text);
  const base = set ?? ownRange.value ?? [0, 255];
  if (!Number.isFinite(v)) return;
  const range: [number, number] = end === 0 ? [v, base[1]] : [base[0], v];
  if (range[0] < range[1]) setAll('range', range);
}

/** The legend of a single image drawn by value. */
const legend = computed(() => {
  const s = single.value;
  let range: [number, number] | null = null;
  if (s?.settings.kind === 'image' && s.layer.image && s.layer.image.bands <= 2) range = s.settings.range ?? s.layer.image.valueRange ?? [0, 255];
  else if (s?.settings.kind === 'hole' && holeShown.value?.numeric) range = s.settings.range ?? holeShown.value.summary.range;
  else if (s?.settings.kind === 'points' && pointsChannel.value?.type === 'number') range = s.settings.range ?? s.layer.points?.legend?.range ?? null;
  else if (s?.settings.kind === 'mesh' && (s.settings.colorMode === 'elevation' || meshColumn.value?.type === 'number')) range = s.settings.range ?? meshRange.value;
  if (!s || !range || (s.settings.kind !== 'image' && s.settings.kind !== 'hole' && s.settings.kind !== 'points' && s.settings.kind !== 'mesh')) return null;
  const [lo, hi] = range;
  const lut = buildElevationLut(lo, hi, s.settings.colormap as ColormapName);
  return { lo: formatValue(lo), hi: formatValue(hi), gradient: cssGradient(lut, lo, hi, 'to right') };
});

/** A single kept fetch: its name, and where it came from. */
const keptRow = computed(() => {
  const s = single.value;
  const f = s && props.doc.fetched[s.layer.id];
  if (!s || !f) return null;
  return { id: s.layer.id, label: f.label, source: props.sources.find((src) => src.id === f.source)?.label ?? f.source };
});
function renameKept(text: string): void {
  const v = text.trim().slice(0, 200);
  if (keptRow.value && v) props.actions.set(['fetched', keptRow.value.id, 'label'], v);
}

const remoteRow = computed<RemoteRow | null>(() => {
  const s = single.value;
  const source = s && props.sources.find((src) => src.id === s.layer.id);
  const remote = source && props.doc.remote[source.id];
  const runtime = source && props.status.remote[source.id];
  if (!s || !source || !remote || !runtime) return null;
  return {
    id: source.id,
    label: source.label,
    attribution: source.attribution,
    settingsSchema: source.settingsSchema,
    livePlanning: source.livePlanning,
    visible: s.settings.visible,
    showOutline: remote.outline,
    state: runtime.state,
    legend: runtime.legend,
  };
});

/** A blank or wrong-typed input becomes the field's default, as the remote controller would make it. */
function setRemoteSetting(row: RemoteRow, key: string, value: unknown): void {
  const field = row.settingsSchema.find((f) => f.key === key);
  if (field) props.actions.set(['remote', row.id, 'settings', key], coerceSetting(field, value));
}

const dataNote = computed(() => {
  const layer = single.value?.layer;
  if (!layer) return '';
  if (layer.data === 'error') return `Unavailable: ${layer.error}`;
  if (layer.data === 'loading') return 'Loading…';
  if (layer.data === 'none' && layer.origin !== 'remote') return 'Loads when first shown.';
  if (layer.progress && layer.error) return `Stopped: ${layer.error}`;
  if (layer.mesh) {
    const { progress } = layer;
    const reading =
      progress && progress.done < progress.total ? `${progress.active ? 'Loading' : 'Loaded'} ${progress.done.toLocaleString()} of ${progress.total.toLocaleString()}. ` : '';
    return `${reading}${layer.mesh.features.toLocaleString()} features, ${layer.mesh.triangles.toLocaleString()} triangles.`;
  }
  return '';
});
const WARNINGS_SHOWN = 10;
const layerWarnings = computed(() => single.value?.layer.warnings ?? []);
</script>

<template>
  <section class="properties">
    <header>
      <div class="titles">
        <h2>{{ title }}</h2>
        <p class="subtitle">{{ subtitle }}</p>
      </div>
      <button type="button" class="link" title="Back to the scene settings" @click="actions.set(['selectedLayers'], [])">Done</button>
    </header>

    <template v-for="f in fields" :key="f.key">
      <label v-if="f.key === 'visible'" class="check">
        <input
          type="checkbox"
          :checked="f.value === true"
          :indeterminate="mixed(f.value)"
          @change="setAll('visible', el($event).checked)"
        />
        {{ LABELS.visible }}
      </label>
      <label v-else-if="f.key === 'opacity'" class="field">
        <span>{{ LABELS.opacity }}: {{ mixed(f.value) ? 'mixed' : `${Math.round((f.value as number) * 100)}%` }}</span>
        <input type="range" min="0" max="1" step="0.05" :value="mixed(f.value) ? 1 : f.value" @input="setAll('opacity', el($event).valueAsNumber)" />
      </label>
      <label v-else-if="f.key === 'pointSize' || f.key === 'width'" class="field">
        <span>{{ LABELS[f.key] }}: {{ mixed(f.value) ? 'mixed' : `${f.value} px` }}</span>
        <input
          type="range"
          :min="(f.key === 'width' ? widthRange : POINT_SIZE_RANGE)[0]"
          :max="(f.key === 'width' ? widthRange : POINT_SIZE_RANGE)[1]"
          step="1"
          :value="mixed(f.value) ? 1 : f.value"
          @input="setAll(f.key, el($event).valueAsNumber)"
        />
      </label>
      <label v-else-if="f.key === 'colorMode'" class="row">
        <span>{{ LABELS.colorMode }}</span>
        <select :value="mixed(f.value) ? '' : f.value" @change="setMeshColoring('colorMode', ($event.target as HTMLSelectElement).value)">
          <option v-if="mixed(f.value)" value="" disabled>(mixed)</option>
          <option value="color">One color</option>
          <option value="elevation">Elevation</option>
          <option value="property" :disabled="meshColumns.length === 0">Property</option>
        </select>
      </label>
      <template v-else-if="f.key === 'property' && allMeshes">
        <label class="row">
          <span>Property</span>
          <select
            :value="mixed(f.value) ? '\u0000' : (f.value ?? '')"
            @change="setMeshColoring('property', ($event.target as HTMLSelectElement).value || null)"
          >
            <option v-if="mixed(f.value)" value="\u0000" disabled>(mixed)</option>
            <option value="">None (one color)</option>
            <option v-for="c in meshColumns" :key="c.name" :value="c.name">{{ c.name }}{{ c.type === 'category' ? ` (${c.categories?.length ?? 0} categories)` : '' }}</option>
          </select>
        </label>
        <ul v-if="meshCategories.length" class="categories">
          <li v-for="c in meshCategories" :key="c.name"><span class="chip" :style="{ background: c.color }"></span>{{ c.name }}</li>
        </ul>
      </template>
      <template v-else-if="f.key === 'property'">
        <label class="row">
          <span>{{ LABELS.property }}</span>
          <select :value="mixed(f.value) ? '' : (f.value ?? '')" @change="setAll('property', ($event.target as HTMLSelectElement).value || null)">
            <option v-if="mixed(f.value)" value="" disabled>(mixed)</option>
            <option v-else value="">{{ holeProperties[0] ? `First (${holeProperties[0].name})` : 'First' }}</option>
            <option v-for="p in holeProperties" :key="p.name" :value="p.name">{{ p.name }} ({{ p.type === 'number' ? 'numbers' : 'categories' }}, {{ p.shape }})</option>
          </select>
        </label>
        <ul v-if="holeLegend.length" class="categories">
          <li v-for="[name, color] in holeLegend" :key="name"><span class="chip" :style="{ background: color }"></span>{{ name }}</li>
        </ul>
      </template>
      <template v-else-if="f.key === 'colorBy'">
        <label class="row">
          <span>{{ LABELS.colorBy }}</span>
          <select
            :value="mixed(f.value) ? '\u0000' : (f.value ?? '')"
            @change="
              setAll('colorBy', ($event.target as HTMLSelectElement).value || null);
              setAll('range', null);
            "
          >
            <option v-if="mixed(f.value)" value="\u0000" disabled>(mixed)</option>
            <option value="">Elevation</option>
            <option v-for="c in pointChannels" :key="c.name" :value="c.name">{{ c.name }}{{ c.type === 'category' ? ` (${c.categories?.length ?? 0} categories)` : '' }}</option>
          </select>
        </label>
        <ul v-if="pointsCategories.length" class="categories">
          <li v-for="[name, color] in pointsCategories" :key="name"><span class="chip" :style="{ background: color }"></span>{{ name }}</li>
        </ul>
      </template>
      <label v-else-if="f.key === 'collar'" class="row">
        <span>{{ LABELS.collar }}</span>
        <select :value="mixed(f.value) ? '' : f.value" @change="setAll('collar', ($event.target as HTMLSelectElement).value)">
          <option v-if="mixed(f.value)" value="" disabled>(mixed)</option>
          <option value="file">the hole's tables</option>
          <option value="dem">the DEM (ground surface)</option>
        </select>
      </label>
      <label v-else-if="f.key === 'color'" class="row">
        <span>{{ LABELS.color }}<template v-if="mixed(f.value)"> (mixed)</template></span>
        <input type="color" :value="mixed(f.value) ? '#808080' : f.value" @input="setAll('color', el($event).value)" />
      </label>
      <label v-else-if="f.key === 'colormap'" class="row">
        <span>{{ LABELS.colormap }}</span>
        <select :value="mixed(f.value) ? '' : f.value" @change="setAll('colormap', ($event.target as HTMLSelectElement).value)">
          <option v-if="mixed(f.value)" value="" disabled>(mixed)</option>
          <option v-for="name in COLORMAPS" :key="name" :value="name">{{ name }}</option>
        </select>
      </label>
      <template v-else-if="f.key === 'range'">
        <div class="row range">
          <span>Range</span>
          <input
            type="number"
            step="any"
            aria-label="Low end of the colormap"
            :value="Array.isArray(f.value) ? f.value[0] : ''"
            :placeholder="mixed(f.value) ? '(mixed)' : ownRange ? formatValue(ownRange[0]) : 'auto'"
            @change="setRangeEnd(0, el($event).value, f.value)"
          />
          <span>to</span>
          <input
            type="number"
            step="any"
            aria-label="High end of the colormap"
            :value="Array.isArray(f.value) ? f.value[1] : ''"
            :placeholder="mixed(f.value) ? '(mixed)' : ownRange ? formatValue(ownRange[1]) : 'auto'"
            @change="setRangeEnd(1, el($event).value, f.value)"
          />
        </div>
        <div v-if="legend" class="legend">
          <div class="bar" :style="{ background: legend.gradient }"></div>
          <div class="ends"><span>{{ legend.lo }}</span><span>{{ legend.hi }}</span></div>
        </div>
      </template>
      <label v-else-if="f.key === 'crs'" class="row">
        <span title="The coordinate system of the holes' x and y. Blank for their set's own.">Coordinates in</span>
        <input
          type="text"
          list="zv-crs-choices"
          spellcheck="false"
          :value="mixed(f.value) || f.value === null ? '' : f.value"
          :placeholder="mixed(f.value) ? '(mixed)' : setCrs ? `${crsLabel(setCrs)} (the set's)` : 'none: choose one'"
          @change="setCrsText(el($event).value)"
        />
        <datalist id="zv-crs-choices">
          <option v-for="c in CRS_CHOICES" :key="c.code" :value="c.code">{{ c.label }}</option>
        </datalist>
      </label>
      <template v-else-if="f.key === 'height'">
        <label class="row">
          <input type="checkbox" :checked="heightOn" :indeterminate="mixed(f.value)" @change="setHeight(el($event).checked)" />
          <span title="Draw the image at its own values as heights, value × scale + offset feet, in place of draping it">Height from values</span>
        </label>
        <template v-if="heightOn">
          <label class="row">
            <span title="Feet per unit of the values: 1 for feet, 3.28084 for metres">Scale, ft per unit</span>
            <input type="number" step="any" :value="(f.value as { scale: number }).scale" @change="setHeightPart('scale', el($event).value)" />
          </label>
          <label class="row">
            <span>Offset, ft</span>
            <input type="number" step="any" :value="(f.value as { offset: number }).offset" @change="setHeightPart('offset', el($event).value)" />
          </label>
        </template>
      </template>
      <template v-else-if="f.key === 'drapeTarget' && surfaceTargets.length && !heightOn">
        <label class="row">
          <input type="checkbox" :checked="draped(f.value)" :indeterminate="mixed(f.value)" @change="setDraped(el($event).checked)" />
          <span>Drape on a surface</span>
        </label>
        <label v-if="mixed(f.value) || draped(f.value)" class="row">
          <span>{{ LABELS.drapeTarget }}</span>
          <select :value="mixed(f.value) ? '' : f.value" @change="setAll('drapeTarget', ($event.target as HTMLSelectElement).value)">
            <option v-if="mixed(f.value)" value="" disabled>(mixed)</option>
            <option v-for="t in surfaceTargets" :key="t.id" :value="t.id">{{ t.label }}</option>
          </select>
        </label>
      </template>
      <label v-else-if="f.key === 'elevation' && !draped(drapeField?.value) && !heightOn" class="row">
        <span>Elevation, ft</span>
        <input
          type="number"
          step="any"
          :value="mixed(f.value) || f.value === null ? '' : f.value"
          :placeholder="mixed(f.value) ? '(mixed)' : 'top of data'"
          @change="setElevation(el($event).value)"
        />
      </label>
    </template>

    <MeshFilter
      v-if="filtered"
      :key="filtered.id"
      :columns="filtered.mesh.columns"
      :filter="filtered.filter"
      :shown="filtered.mesh.shown"
      :total="filtered.mesh.features"
      :unknown="filtered.mesh.unknownFilter"
      @change="actions.set(['layers', filtered!.id, 'filter'], $event)"
    />

    <RemoteControls
      v-if="remoteRow"
      :row="remoteRow"
      @fetch="actions.fetchRemote(remoteRow.id)"
      @check="actions.checkRemote(remoteRow.id)"
      @cancel="actions.cancelRemote(remoteRow.id)"
      @setting="(key, value) => setRemoteSetting(remoteRow!, key, value)"
      @outline="actions.set(['remote', remoteRow.id, 'outline'], $event)"
      @keep="actions.keepFetch(remoteRow.id)"
    />

    <div v-if="keptRow" class="kept">
      <label class="row">
        <span>Name</span>
        <input type="text" maxlength="200" :value="keptRow.label" @change="renameKept(el($event).value)" />
      </label>
      <p class="note">Fetched from {{ keptRow.source }}; saved views fetch it again for the same area.</p>
      <button type="button" @click="actions.removeFetched(keptRow.id)">Remove</button>
    </div>

    <div v-if="holes.length" class="hole-actions">
      <button type="button" title="Move the camera to these holes" @click="actions.frameLayers(holeIds)">Zoom to</button>
      <button type="button" class="logs" @click="actions.showLogs()">Show {{ holes.length === 1 ? 'log' : `${holes.length} logs` }}</button>
      <button type="button" title="Hide the other holes of the set" @click="isolate">Show only these</button>
      <button type="button" @click="showAllHoles">Show all holes</button>
    </div>

    <template v-if="single">
      <p v-if="dataNote" class="note" :class="{ error: single.layer.data === 'error' || (single.layer.progress && single.layer.error) }">{{ dataNote }}</p>
      <ul v-if="layerWarnings.length" class="note">
        <li v-for="(w, i) in layerWarnings.slice(0, WARNINGS_SHOWN)" :key="i">{{ w }}</li>
        <li v-if="layerWarnings.length > WARNINGS_SHOWN">and {{ layerWarnings.length - WARNINGS_SHOWN }} more, in the console</li>
      </ul>
      <p v-if="single.layer.attribution" class="note">{{ single.layer.attribution }}</p>
      <button v-if="single.layer.origin === 'put'" type="button" class="remove" @click="actions.removeLayer(single.layer.id)">
        Remove layer
      </button>
    </template>
  </section>
</template>

<style scoped>
.properties {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.categories {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 0.15rem 0.6rem;
  font-size: 0.78rem;
}

.chip {
  display: inline-block;
  width: 0.7rem;
  height: 0.7rem;
  margin-right: 0.25rem;
  border-radius: 2px;
  vertical-align: -0.05rem;
}

.hole-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3rem;
}

header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 0.5rem;
}

.titles {
  min-width: 0;
}

h2 {
  margin: 0;
  font-size: 0.95rem;
  overflow-wrap: anywhere;
}

.subtitle {
  margin: 0;
  font-size: 0.75rem;
  opacity: 0.7;
}

button.link {
  background: none;
  border: none;
  color: var(--zv-link);
  cursor: pointer;
  padding: 0;
  font: inherit;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}

.check {
  display: flex;
  align-items: center;
  gap: 0.35rem;
}

.row {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}

.range input {
  width: 5.5em;
  min-width: 0;
}

.legend .bar {
  height: 10px;
  border-radius: 2px;
}

.legend .ends {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  opacity: 0.8;
}

.row select {
  flex: 1;
  min-width: 0;
}

.row input[type='color'] {
  width: 2rem;
  height: 1.2rem;
  padding: 0;
  border: none;
  background: none;
}

.note {
  margin: 0;
  font-size: 0.75rem;
  opacity: 0.7;
  overflow-wrap: anywhere;
}

.note.error {
  color: var(--zv-error);
  opacity: 1;
}

.remove {
  align-self: flex-start;
}
</style>
