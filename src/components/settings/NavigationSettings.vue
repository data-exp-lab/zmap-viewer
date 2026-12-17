<script setup lang="ts">
import { MOVE_SPEED_RANGE, type NavigationMode } from '../../settings';
import type { ViewerContext } from '../../plugins/types';

defineProps<{ ctx: ViewerContext }>();
</script>

<template>
  <div class="rows">
    <fieldset class="row">
      <legend>Mouse</legend>
      <label class="check">
        <input
          type="radio"
          name="navigation"
          :checked="ctx.preferences.value.navigation === 'map'"
          @change="ctx.setPreference('navigation', 'map' as NavigationMode)"
        />
        Map: the ground stays level; drag to move it, right-drag to orbit, Shift-drag to look around
      </label>
      <label class="check">
        <input
          type="radio"
          name="navigation"
          :checked="ctx.preferences.value.navigation === 'trackball'"
          @change="ctx.setPreference('navigation', 'trackball' as NavigationMode)"
        />
        Free rotation (trackball)
      </label>
    </fieldset>
    <label class="row">
      <span>Movement speed: {{ ctx.preferences.value.moveSpeed }}×</span>
      <input
        type="range"
        :min="MOVE_SPEED_RANGE[0]"
        :max="MOVE_SPEED_RANGE[1]"
        step="0.25"
        :value="ctx.preferences.value.moveSpeed"
        @input="ctx.setPreference('moveSpeed', ($event.target as HTMLInputElement).valueAsNumber)"
      />
    </label>
    <p class="note">
      Flying with the keys or a SpaceMouse, and zooming with the wheel; hold Shift to go four times faster. A SpaceMouse is
      connected, and its own speed set, with “3D mouse” under the compass.
    </p>
  </div>
</template>

<style scoped src="./settings.css"></style>
