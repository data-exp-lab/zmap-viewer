<script setup lang="ts">
/**
 * The settings, one section at a time; sections come from plugins (see plugins/types.ts). Reka UI
 * gives the dialog its focus trap, Escape and outside-click closing, and the sections their tab
 * semantics and arrow-key movement. It renders in place (no portal), inside the scene, so the
 * theme applies and an embedded viewer keeps it in its own box.
 */
import { computed, ref } from 'vue';
import { DialogClose, DialogContent, DialogOverlay, DialogRoot, DialogTitle, TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui';
import type { SettingsContribution, ViewerContext } from '../plugins/types';
import Icon from './Icon.vue';

const props = defineProps<{ ctx: ViewerContext; sections: SettingsContribution[]; initial?: string }>();
const emit = defineEmits<{ close: [] }>();

const current = ref<string | number>(props.initial && props.sections.some((s) => s.id === props.initial) ? props.initial : (props.sections[0]?.id ?? ''));
const section = computed(() => props.sections.find((s) => s.id === current.value) ?? props.sections[0]);
</script>

<template>
  <DialogRoot :open="true" @update:open="(open) => !open && emit('close')">
    <DialogOverlay class="backdrop" />
    <DialogContent class="dialog" :aria-describedby="undefined">
      <TabsRoot v-model="current" orientation="vertical" activation-mode="automatic" class="tabs">
        <TabsList class="sections" aria-label="Settings sections">
          <DialogTitle as="h2">Settings</DialogTitle>
          <TabsTrigger v-for="s in sections" :key="s.id" :value="s.id" class="section">{{ s.title }}</TabsTrigger>
        </TabsList>
        <section class="content">
          <header>
            <h3>{{ section?.title }}</h3>
            <DialogClose class="close" title="Close (Esc)" aria-label="Close settings">
              <Icon name="close" />
            </DialogClose>
          </header>
          <TabsContent v-for="s in sections" :key="s.id" :value="s.id" class="body">
            <component :is="s.component" :ctx="ctx" />
          </TabsContent>
        </section>
      </TabsRoot>
    </DialogContent>
  </DialogRoot>
</template>

<style scoped>
.backdrop {
  position: absolute;
  inset: 0;
  z-index: 30;
  background: rgba(0, 0, 0, 0.35);
}
.dialog {
  position: absolute;
  z-index: 31;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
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
.tabs {
  flex: 1;
  display: flex;
  min-width: 0;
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
.section {
  text-align: left;
  font: inherit;
  color: inherit;
  background: none;
  border: none;
  border-radius: 4px;
  padding: 0.35rem 0.5rem;
  cursor: pointer;
}
.section:hover {
  background: var(--zv-hover);
}
.section[data-state="active"] {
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
  outline: none;
  overflow: auto;
  padding: 0.4rem 1rem 1rem;
}
</style>
