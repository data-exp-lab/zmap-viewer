<script setup lang="ts">
import type { ViewerContext } from '../../plugins/types';

const props = defineProps<{ ctx: ViewerContext }>();

function setEnabled(id: string, on: boolean): void {
  const off = new Set(props.ctx.preferences.value.disabledPlugins);
  if (on) off.delete(id);
  else off.add(id);
  props.ctx.setPreference('disabledPlugins', [...off]);
}
</script>

<template>
  <ul class="plugins">
    <li v-for="p in ctx.plugins" :key="p.id">
      <label class="check">
        <input
          type="checkbox"
          :checked="p.builtin || !ctx.preferences.value.disabledPlugins.includes(p.id)"
          :disabled="p.builtin"
          @change="setEnabled(p.id, ($event.target as HTMLInputElement).checked)"
        />
        <span>
          <strong>{{ p.title }}</strong>
          <span v-if="p.builtin" class="tag">built in</span>
          <br />
          <span class="note">{{ p.description }}</span>
        </span>
      </label>
    </li>
  </ul>
</template>

<style scoped src="./settings.css"></style>
<style scoped>
.plugins {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}
.tag {
  margin-left: 0.4rem;
  font-size: 0.75rem;
  color: var(--zv-muted);
}
</style>
