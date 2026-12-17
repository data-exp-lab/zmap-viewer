<script setup lang="ts">
import { COLORMAPS } from '../../model/colormaps';
import { VE_RANGE } from '../../model/document';
import type { ViewerContext } from '../../plugins/types';
import type { Preferences } from '../../settings';

const props = defineProps<{ ctx: ViewerContext }>();

function setDefault<K extends keyof Preferences['defaults']>(key: K, value: Preferences['defaults'][K]): void {
  props.ctx.setPreference('defaults', { ...props.ctx.preferences.value.defaults, [key]: value });
}

function fromScene(): void {
  const { verticalExaggeration, colorMode, colormap } = props.ctx.doc.value.scene;
  props.ctx.setPreference('defaults', { verticalExaggeration, colorMode, colormap });
}
</script>

<template>
  <div class="rows">
    <p class="note">A dataset opened without a saved view or link starts with these. Saved views keep their own.</p>
    <label class="row">
      <span>Vertical exaggeration: {{ ctx.preferences.value.defaults.verticalExaggeration }}×</span>
      <input
        type="range"
        :min="VE_RANGE[0]"
        :max="VE_RANGE[1]"
        step="1"
        :value="ctx.preferences.value.defaults.verticalExaggeration"
        @input="setDefault('verticalExaggeration', ($event.target as HTMLInputElement).valueAsNumber)"
      />
    </label>
    <label class="row">
      <span>Coloring</span>
      <select
        :value="ctx.preferences.value.defaults.colorMode"
        @change="setDefault('colorMode', ($event.target as HTMLSelectElement).value as Preferences['defaults']['colorMode'])"
      >
        <option value="unit">Unit color</option>
        <option value="elevation">Elevation</option>
      </select>
    </label>
    <label class="row">
      <span>Elevation colormap</span>
      <select
        :value="ctx.preferences.value.defaults.colormap"
        @change="setDefault('colormap', ($event.target as HTMLSelectElement).value as Preferences['defaults']['colormap'])"
      >
        <option v-for="name in COLORMAPS" :key="name" :value="name">{{ name }}</option>
      </select>
    </label>
    <div>
      <button type="button" :disabled="!ctx.status.value" @click="fromScene">Use this scene’s settings</button>
    </div>
  </div>
</template>

<style scoped src="./settings.css"></style>
