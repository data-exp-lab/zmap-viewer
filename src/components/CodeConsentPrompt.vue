<script setup lang="ts">
/** Asks before Python someone else wrote runs (`codeConsent`); closing the dialog runs nothing. */
import { computed } from 'vue';
import { DialogContent, DialogDescription, DialogOverlay, DialogRoot, DialogTitle } from 'reka-ui';
import type { WaitingCode } from '../python/consent';

const props = defineProps<{ waiting: readonly WaitingCode[] }>();
const emit = defineEmits<{ answer: [run: boolean] }>();

const fromAssistant = computed(() => props.waiting.every((w) => w.source === 'assistant'));
const title = computed(() => {
  const n = props.waiting.length;
  const scripts = n === 1 ? 'a Python script' : `${n} Python scripts`;
  return fromAssistant.value ? `Run ${scripts} the assistant wrote?` : `Run ${scripts} that came with this view?`;
});
</script>

<template>
  <DialogRoot :open="true" @update:open="(open) => !open && emit('answer', false)">
    <DialogOverlay class="backdrop" />
    <DialogContent class="prompt">
      <DialogTitle class="title">{{ title }}</DialogTitle>
      <DialogDescription class="description">
        Python runs in this page with the viewer’s own access. It can read every layer and table that is loaded, and send
        them anywhere on the internet. Run it only if you trust where it came from and have read what it does.
      </DialogDescription>
      <div class="scripts">
        <pre v-for="w in waiting" :key="w.code" class="code">{{ w.code }}</pre>
      </div>
      <div class="buttons">
        <button type="button" class="primary" @click="emit('answer', false)">Don’t run</button>
        <button type="button" @click="emit('answer', true)">Run</button>
      </div>
    </DialogContent>
  </DialogRoot>
</template>

<style scoped>
.backdrop {
  position: absolute;
  inset: 0;
  z-index: 50;
  background: rgb(0 0 0 / 20%);
}
.prompt {
  position: absolute;
  z-index: 51;
  top: 8%;
  left: 50%;
  transform: translateX(-50%);
  width: min(40rem, calc(100% - 2rem));
  max-height: 80%;
  display: flex;
  flex-direction: column;
  padding: 0.7rem 0.8rem;
  border: 1px solid var(--zv-rule);
  border-radius: 8px;
  background: var(--zv-panel-bg);
  color: var(--zv-text);
  box-shadow: 0 8px 28px rgb(0 0 0 / 30%);
}
.title {
  margin: 0 0 0.4rem;
  font-size: 0.9rem;
  font-weight: 600;
}
.description {
  margin: 0 0 0.5rem;
  font-size: 0.8rem;
  color: var(--zv-muted);
}
.scripts {
  overflow: auto;
  min-height: 0;
}
.code {
  margin: 0 0 0.4rem;
  padding: 0.4rem 0.55rem;
  border: 1px solid var(--zv-rule);
  border-radius: 5px;
  background: var(--zv-page-bg);
  font-size: 0.75rem;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.buttons {
  display: flex;
  justify-content: flex-end;
  gap: 0.4rem;
  margin-top: 0.6rem;
}
.buttons button {
  font: inherit;
  font-size: 0.85rem;
  padding: 0.2rem 0.7rem;
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
  background: none;
  color: inherit;
  cursor: pointer;
}
.buttons .primary {
  background: var(--zv-active);
}
</style>
