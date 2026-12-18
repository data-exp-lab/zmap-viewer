<script setup lang="ts">
/** A one-line question a command asks (`ctx.commands.prompt`): Enter answers, Escape cancels. */
import { ref } from 'vue';
import { DialogContent, DialogDescription, DialogOverlay, DialogRoot, DialogTitle } from 'reka-ui';
import type { PromptOptions } from '../plugins/types';

const props = defineProps<{ options: PromptOptions }>();
const emit = defineEmits<{ answer: [value: string | null] }>();

const value = ref(props.options.value ?? '');
const error = ref('');

function submit(): void {
  const problem = props.options.validate?.(value.value) ?? '';
  if (problem) {
    error.value = problem;
    return;
  }
  emit('answer', value.value);
}
</script>

<template>
  <DialogRoot :open="true" @update:open="(open) => !open && emit('answer', null)">
    <DialogOverlay class="backdrop" />
    <DialogContent class="prompt" v-bind="options.description ? {} : { 'aria-describedby': undefined }">
      <form @submit.prevent="submit">
        <DialogTitle class="title">{{ options.title }}</DialogTitle>
        <DialogDescription v-if="options.description" class="description">{{ options.description }}</DialogDescription>
        <input
          v-model="value"
          class="field"
          :placeholder="options.placeholder"
          :aria-label="options.title"
          :aria-invalid="error ? 'true' : undefined"
          autocomplete="off"
          spellcheck="false"
          @input="error = ''"
          @focus="($event.target as HTMLInputElement).select()"
        />
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <div class="buttons">
          <button type="button" @click="emit('answer', null)">Cancel</button>
          <button type="submit" class="primary">{{ options.ok ?? 'OK' }}</button>
        </div>
      </form>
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
  top: 12%;
  left: 50%;
  transform: translateX(-50%);
  width: min(28rem, calc(100% - 2rem));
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
  margin: 0 0 0.4rem;
  font-size: 0.8rem;
  color: var(--zv-muted);
}
.field {
  width: 100%;
  box-sizing: border-box;
  padding: 0.4rem 0.55rem;
  border: 1px solid var(--zv-rule);
  border-radius: 5px;
  background: var(--zv-page-bg);
  color: inherit;
  font: inherit;
  font-size: 0.9rem;
}
.error {
  margin: 0.3rem 0 0;
  font-size: 0.8rem;
  color: var(--zv-error, #c62828);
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
