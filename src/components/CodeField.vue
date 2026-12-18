<script setup lang="ts">
/**
 * A small code editor for a parameter (a stack step's query, a chart's script). Edits are given
 * back on Ctrl/Cmd+Enter or when the field loses focus, so a script does not run on every key.
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { basicSetup, EditorView } from 'codemirror';
import { keymap } from '@codemirror/view';
import { Compartment, Prec } from '@codemirror/state';
import { python } from '@codemirror/lang-python';
import { sql } from '@codemirror/lang-sql';
import { oneDark } from '@codemirror/theme-one-dark';

const props = defineProps<{ value: string; language: 'sql' | 'python'; dark: boolean; label: string; minLines?: number }>();
const emit = defineEmits<{ commit: [value: string] }>();

const host = ref<HTMLElement | null>(null);
let view: EditorView | null = null;
const themeSlot = new Compartment();

function commit(): boolean {
  const text = view?.state.doc.toString() ?? '';
  if (text !== props.value) emit('commit', text);
  return true;
}

onMounted(() => {
  if (!host.value) return;
  view = new EditorView({
    parent: host.value,
    doc: props.value,
    extensions: [
      basicSetup,
      props.language === 'python' ? python() : sql(),
      themeSlot.of(props.dark ? oneDark : []),
      EditorView.contentAttributes.of({ 'aria-label': props.label }),
      EditorView.domEventHandlers({ blur: () => void commit() }),
      Prec.highest(keymap.of([{ key: 'Mod-Enter', run: commit }])),
      EditorView.theme({ '&': { minHeight: `${(props.minLines ?? 4) * 1.4}em` }, '.cm-scroller': { fontFamily: 'var(--zv-mono, ui-monospace, monospace)' } }),
    ],
  });
});

// Changes from elsewhere (undo, another window) replace the text, unless they are what is here.
watch(
  () => props.value,
  (v) => {
    if (view && v !== view.state.doc.toString()) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: v } });
  },
);
watch(
  () => props.dark,
  (d) => view?.dispatch({ effects: themeSlot.reconfigure(d ? oneDark : []) }),
);

onBeforeUnmount(() => {
  view?.destroy();
  view = null;
});
</script>

<template>
  <div ref="host" class="code-field"></div>
</template>

<style scoped>
.code-field {
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
  overflow: hidden;
  font-size: 0.78rem;
}

.code-field :deep(.cm-editor.cm-focused) {
  outline: none;
}
</style>
