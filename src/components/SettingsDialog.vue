<script setup lang="ts">
/** The settings, one section at a time; sections come from plugins (see plugins/types.ts). */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type { SettingsContribution, ViewerContext } from '../plugins/types';
import Icon from './Icon.vue';

const props = defineProps<{ ctx: ViewerContext; sections: SettingsContribution[]; initial?: string }>();
const emit = defineEmits<{ close: [] }>();

const current = ref(props.initial && props.sections.some((s) => s.id === props.initial) ? props.initial : props.sections[0]?.id);
const section = computed(() => props.sections.find((s) => s.id === current.value) ?? props.sections[0]);
const dialog = ref<HTMLElement | null>(null);

function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') emit('close');
}
onMounted(() => {
  window.addEventListener('keydown', onKey);
  dialog.value?.focus();
});
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <div class="backdrop" @pointerdown.self="emit('close')">
    <div ref="dialog" class="dialog" role="dialog" aria-modal="true" aria-label="Settings" tabindex="-1">
      <nav class="sections">
        <h2>Settings</h2>
        <button
          v-for="s in sections"
          :key="s.id"
          type="button"
          :class="{ active: s.id === section?.id }"
          :aria-current="s.id === section?.id ? 'page' : undefined"
          @click="current = s.id"
        >
          {{ s.title }}
        </button>
      </nav>
      <section class="content">
        <header>
          <h3>{{ section?.title }}</h3>
          <button type="button" class="close" title="Close (Esc)" aria-label="Close settings" @click="emit('close')">
            <Icon name="close" />
          </button>
        </header>
        <div class="body">
          <component :is="section.component" v-if="section" :ctx="ctx" />
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.backdrop {
  position: absolute;
  inset: 0;
  z-index: 30;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.35);
}
.dialog {
  display: flex;
  width: min(46rem, calc(100% - 2rem));
  height: min(32rem, calc(100% - 2rem));
  border-radius: 8px;
  overflow: hidden;
  background: var(--zv-page-bg);
  border: 1px solid var(--zv-rule);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.35);
  font-size: 0.875rem;
  outline: none;
}
.sections {
  flex: 0 0 11rem;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 0.8rem 0.5rem;
  background: var(--zv-chrome-bg);
  border-right: 1px solid var(--zv-rule);
}
.sections h2 {
  margin: 0 0.5rem 0.6rem;
  font-size: 1rem;
}
.sections button {
  text-align: left;
  font: inherit;
  color: inherit;
  background: none;
  border: none;
  border-radius: 4px;
  padding: 0.35rem 0.5rem;
  cursor: pointer;
}
.sections button:hover {
  background: var(--zv-hover);
}
.sections button.active {
  background: var(--zv-active);
  font-weight: 600;
}
.content {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.content header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.8rem 1rem 0.4rem;
}
.content h3 {
  margin: 0;
  font-size: 1rem;
}
.close {
  color: inherit;
  background: none;
  border: none;
  cursor: pointer;
  padding: 2px;
  border-radius: 4px;
}
.close:hover {
  background: var(--zv-hover);
}
.body {
  flex: 1;
  overflow: auto;
  padding: 0.4rem 1rem 1rem;
}
</style>
