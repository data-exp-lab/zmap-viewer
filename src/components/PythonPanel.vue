<script setup lang="ts">
/** Python on the scene's layers, for trying operations; runs can be downloaded as a script. */
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { basicSetup, EditorView } from 'codemirror';
import { keymap } from '@codemirror/view';
import { Compartment, Prec } from '@codemirror/state';
import { python } from '@codemirror/lang-python';
import { oneDark } from '@codemirror/theme-one-dark';
import type { SceneEngine } from '../scene/engine';
import type { Theme } from '../theme';
import { loadPython, runPython } from '../python/runtime';
import { sessionScript, type Run } from '../python/session';

const props = defineProps<{
  engine: () => SceneEngine | null;
  theme: Theme;
  /** Named in a downloaded script. */
  dataset: string;
}>();
const emit = defineEmits<{ close: [] }>();

const host = ref<HTMLDivElement | null>(null);
const outputEl = ref<HTMLPreElement | null>(null);
const output = ref('');
const state = ref<'loading' | 'ready' | 'running' | 'failed'>('loading');
const runs: Run[] = [];
const runCount = ref(0);
const picker = ref<HTMLInputElement | null>(null);
let view: EditorView | null = null;
const themeSlot = new Compartment();

function starter(): string {
  const s = props.engine()?.status.layers.filter((l) => l.kind === 'surface') ?? [];
  const [a, b] = [s[0]?.id ?? 'top', s[1]?.id ?? s[0]?.id ?? 'base'];
  return `import numpy as np
from viewer import surfaces, remote_layers, get, points, put, remove

print(surfaces())
a = get("${a}")
b = get("${b}")
put("thickness", a.values - b.values, like=a, label="${a} minus ${b}")

# Smooth a surface, keeping its empty nodes empty (loads scipy on first use):
# from scipy.ndimage import uniform_filter
# filled = np.where(np.isnan(a.values), np.nanmean(a.values), a.values)
# put("${a}", np.where(np.isnan(a.values), np.nan, uniform_filter(filled, 9)), like=a)
`;
}

function write(text: string): void {
  output.value += text.endsWith('\n') ? text : `${text}\n`;
  void nextTick(() => outputEl.value?.scrollTo({ top: outputEl.value.scrollHeight }));
}

async function run(): Promise<void> {
  if (!view || state.value !== 'ready') return;
  const code = view.state.doc.toString();
  if (!code.trim()) return;
  state.value = 'running';
  write(`>>> run ${runs.length + 1}`);
  // Let the panel show that it is running before Python takes the main thread.
  await new Promise((r) => setTimeout(r, 30));
  const ok = await runPython(code, write);
  runs.push({ code, ok, at: new Date() });
  runCount.value = runs.length;
  state.value = 'ready';
}

function download(): void {
  const blob = new Blob([sessionScript(runs, props.dataset)], { type: 'text/x-python' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'zmap-session.py';
  a.click();
  URL.revokeObjectURL(a.href);
}

async function openScript(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || !view) return;
  if (file.size > 1_000_000) {
    write(`${file.name}: larger than 1 MB, not opened`);
    return;
  }
  const text = await file.text();
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
  write(`Opened ${file.name}: Run to apply it.`);
}

onMounted(async () => {
  if (!host.value) return;
  view = new EditorView({
    parent: host.value,
    doc: starter(),
    extensions: [
      basicSetup,
      python(),
      themeSlot.of(props.theme === 'dark' ? oneDark : []),
      Prec.highest(keymap.of([{ key: 'Shift-Enter', run: () => (void run(), true) }])),
    ],
  });
  write('Loading Python (Pyodide and NumPy, about 15 MB the first time)…');
  try {
    await loadPython(props.engine);
    state.value = 'ready';
    write('Ready. Shift+Enter runs the editor. Variables carry over between runs.');
  } catch (err) {
    state.value = 'failed';
    write(`Python could not load: ${err instanceof Error ? err.message : String(err)}`);
  }
});

watch(
  () => props.theme,
  (t) => view?.dispatch({ effects: themeSlot.reconfigure(t === 'dark' ? oneDark : []) }),
);

onBeforeUnmount(() => view?.destroy());
</script>

<template>
  <section class="python" aria-label="Python">
    <header>
      <strong>Python</strong>
      <span class="state">{{ state === 'loading' ? 'loading…' : state === 'running' ? 'running…' : state === 'failed' ? 'unavailable' : '' }}</span>
      <span class="spacer"></span>
      <button type="button" :disabled="state !== 'ready'" title="Run the editor (Shift+Enter)" @click="run">Run</button>
      <button type="button" title="Load a script into the editor" @click="picker?.click()">Open script…</button>
      <button type="button" :disabled="runCount === 0" title="Download every run so far as a Python script" @click="download">
        Download script
      </button>
      <button type="button" class="link" title="Close (Python and its variables stay loaded)" @click="emit('close')">Close</button>
      <input ref="picker" type="file" accept=".py,text/x-python,text/plain" hidden @change="openScript" />
    </header>
    <div ref="host" class="editor"></div>
    <pre ref="outputEl" class="output">{{ output }}</pre>
  </section>
</template>

<style scoped>
.python {
  position: absolute;
  right: 12px;
  bottom: 12px;
  width: min(620px, calc(100% - 360px));
  height: min(460px, 60%);
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  padding: 0.5rem;
  border-radius: 6px;
  background: var(--zv-panel-bg);
  font-size: 0.85rem;
  z-index: 2;
}

header {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}

.spacer {
  flex: 1;
}

.state {
  color: var(--zv-muted);
}

button.link {
  background: none;
  border: none;
  color: var(--zv-link);
  cursor: pointer;
}

.editor {
  flex: 3;
  min-height: 0;
  overflow: auto;
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
}

.editor :deep(.cm-editor) {
  height: 100%;
}

.output {
  flex: 2;
  min-height: 0;
  margin: 0;
  padding: 0.4rem;
  overflow: auto;
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
  font-size: 0.8rem;
  white-space: pre-wrap;
}
</style>
