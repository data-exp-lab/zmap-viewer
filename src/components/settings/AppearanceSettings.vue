<script setup lang="ts">
import type { ViewerContext } from '../../plugins/types';
import type { ThemeChoice } from '../../theme';

defineProps<{ ctx: ViewerContext }>();
const checked = (e: Event) => (e.target as HTMLInputElement).checked;
</script>

<template>
  <div class="rows">
    <label v-if="ctx.themeChoice.value" class="row">
      <span>Theme</span>
      <select :value="ctx.themeChoice.value" @change="ctx.setThemeChoice(($event.target as HTMLSelectElement).value as ThemeChoice)">
        <option value="auto">Same as system</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </label>
    <label class="check">
      <input type="checkbox" :checked="ctx.preferences.value.navControls" @change="ctx.setPreference('navControls', checked($event))" />
      Show the compass and navigation buttons
    </label>
    <label class="check">
      <input type="checkbox" :checked="ctx.preferences.value.minimap" @change="ctx.setPreference('minimap', checked($event))" />
      Show the minimap
    </label>
  </div>
</template>

<style scoped src="./settings.css"></style>
