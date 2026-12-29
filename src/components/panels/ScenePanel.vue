<script setup lang="ts">
/** What applies to the whole scene: vertical exaggeration, how surfaces are colored, and the scale bar. */
import { ref } from 'vue';
import { COLORMAPS, formatFeet } from '@data-exp-lab/layers';
import { VE_RANGE } from '../../model/document';
import type { ViewerContext } from '../../plugins/types';

const props = defineProps<{ ctx: ViewerContext }>();

const set = (path: string[], value: unknown) => props.ctx.actions.set(path, value);
const input = (e: Event) => e.target as HTMLInputElement;

const moveMessage = ref('');
async function moveToCentre(): Promise<void> {
  const at = await props.ctx.engine()?.viewCentre();
  moveMessage.value = at ? '' : 'Nothing is at the centre of the view: turn it onto the data first.';
  if (at) set(['scene', 'scaleBar', 'at'], at);
}
</script>

<template>
  <section v-if="ctx.status.value" class="scene">
    <label class="field">
      <span>Vertical exaggeration: {{ ctx.doc.value.scene.verticalExaggeration }}×</span>
      <input
        type="range"
        :min="VE_RANGE[0]"
        :max="VE_RANGE[1]"
        step="1"
        :value="ctx.doc.value.scene.verticalExaggeration"
        @input="set(['scene', 'verticalExaggeration'], input($event).valueAsNumber)"
      />
    </label>

    <fieldset class="field coloring">
      <legend>Coloring</legend>
      <label>
        <input type="radio" value="unit" :checked="ctx.doc.value.scene.colorMode === 'unit'" @change="set(['scene', 'colorMode'], 'unit')" />
        Unit color
      </label>
      <label>
        <input
          type="radio"
          value="elevation"
          :checked="ctx.doc.value.scene.colorMode === 'elevation'"
          @change="set(['scene', 'colorMode'], 'elevation')"
        />
        Elevation
      </label>
    </fieldset>

    <template v-if="ctx.doc.value.scene.colorMode === 'elevation'">
      <label class="colormap">
        <span>Colormap</span>
        <select :value="ctx.doc.value.scene.colormap" @change="set(['scene', 'colormap'], ($event.target as HTMLSelectElement).value)">
          <option v-for="name in COLORMAPS" :key="name" :value="name">{{ name }}</option>
        </select>
      </label>

      <label class="shared-scale">
        <input
          type="checkbox"
          :checked="ctx.doc.value.scene.surfacesShareScale"
          @change="set(['scene', 'surfacesShareScale'], input($event).checked)"
        />
        Share color scale with remote layers
      </label>

      <div class="legend">
        <div class="legend-bar" :style="{ background: ctx.status.value.legend.gradient }"></div>
        <div class="legend-labels">
          <span>{{ formatFeet(ctx.status.value.legend.range[1]) }}</span>
          <span>{{ formatFeet((ctx.status.value.legend.range[0] + ctx.status.value.legend.range[1]) / 2) }}</span>
          <span>{{ formatFeet(ctx.status.value.legend.range[0]) }}</span>
        </div>
      </div>
    </template>

    <fieldset class="scale-bar">
      <legend>Scale bar</legend>
      <label>
        <input
          type="checkbox"
          :checked="ctx.doc.value.scene.scaleBar.visible"
          @change="set(['scene', 'scaleBar', 'visible'], input($event).checked)"
        />
        Show a striped post with elevations, and arms that measure distance
      </label>
      <div v-if="ctx.doc.value.scene.scaleBar.visible" class="row">
        <button type="button" title="Stand the scale bar on the ground at the centre of the view" @click="moveToCentre">Move to view centre</button>
        <button type="button" :disabled="!ctx.doc.value.scene.scaleBar.at" title="Stand it at the south-west corner of the data" @click="set(['scene', 'scaleBar', 'at'], null)">
          Corner
        </button>
      </div>
      <p v-if="moveMessage" class="hint">{{ moveMessage }}</p>
    </fieldset>

    <p class="hint">
      New datasets start with the defaults in
      <button type="button" class="link" @click="ctx.workspace.openSettings('defaults')">Settings</button>.
    </p>
  </section>
</template>

<style scoped>
.scene {
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}
.coloring {
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
  padding: 0.3rem 0.5rem;
  flex-direction: row;
  gap: 0.8rem;
}
.coloring legend {
  padding: 0 0.2rem;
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
.shared-scale {
  font-size: 0.8rem;
}
.legend {
  display: flex;
  gap: 0.5rem;
  height: 8rem;
}
.legend-bar {
  width: 0.9rem;
  border-radius: 2px;
  border: 1px solid var(--zv-rule);
}
.legend-labels {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  font-variant-numeric: tabular-nums;
}
.scale-bar {
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
  padding: 0.3rem 0.5rem;
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}
.scale-bar legend {
  padding: 0 0.2rem;
}
.scale-bar .row {
  display: flex;
  gap: 0.4rem;
}
.hint {
  margin: 0;
  color: var(--zv-muted);
  font-size: 0.8rem;
}
button.link {
  background: none;
  border: none;
  color: var(--zv-link);
  cursor: pointer;
  padding: 0;
  font: inherit;
}
</style>
