<script setup lang="ts">
/** Python on the scene's layers, for trying operations; runs can be downloaded as a script. */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { ColumnTable } from '@data-exp-lab/tables';
import { layerTables } from '../data/layerTables';
import { basicSetup, EditorView } from 'codemirror';
import { keymap } from '@codemirror/view';
import { Compartment, Prec } from '@codemirror/state';
import { python } from '@codemirror/lang-python';
import { oneDark } from '@codemirror/theme-one-dark';
import type { SceneEngine } from '../scene/engine';
import type { ViewerContext } from '../plugins/types';
import { loadPython, runPython } from '../python/runtime';
import { sessionScript, type Run } from '../python/session';
import { useScriptBuffer } from './scriptBuffer';
import { editorRequest, requestedText, takeEditorRequest } from './editorRequests';

const props = defineProps<{ ctx: ViewerContext }>();
const engine = (): SceneEngine | null => props.ctx.engine();

const host = ref<HTMLDivElement | null>(null);
const outputEl = ref<HTMLPreElement | null>(null);
const output = ref('');
const state = ref<'loading' | 'ready' | 'running' | 'failed'>('loading');
const runs: Run[] = [];
const runCount = ref(0);
const picker = ref<HTMLInputElement | null>(null);
let view: EditorView | null = null;
const themeSlot = new Compartment();
/** Not editable while the engine loads. */
const editableSlot = new Compartment();
const buffer = useScriptBuffer(props.ctx, 'python', () => view);
const { current: openId, list: savedScripts } = buffer;
/** Text sent from the layer tree's menu: shown in the scratch buffer. */
function takeRequest(): void {
  if (!view) return;
  const r = takeEditorRequest('python');
  if (!r) return;
  buffer.show(null);
  const text = requestedText(view.state.doc.toString(), r);
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: text.length } });
}
watch(editorRequest, takeRequest);
/** The first modifier that uses the open script: its inputs are set as Table variables when the script runs here. */
const boundBy = computed(() => {
  const id = openId.value;
  const found = id ? Object.values(props.ctx.doc.value.modifiers).find((m) => m.op === 'python' && m.script === id) : undefined;
  return found && Object.keys(found.inputs).length ? found : null;
});
function boundInputs(): Record<string, ColumnTable> {
  const e = engine();
  if (!boundBy.value || !e) return {};
  const all = layerTables(e.tableSource());
  const out: Record<string, ColumnTable> = {};
  for (const [name, table] of Object.entries(boundBy.value.inputs)) {
    const t = all.find((x) => x.name === table);
    if (!t) throw new Error(`${name}: there is no table ${table} (yet)`);
    out[name] = t.table();
  }
  return out;
}

function starter(): string {
  const s = engine()?.status.layers.filter((l) => l.kind === 'surface') ?? [];
  const [a, b] = [s[0]?.id ?? 'top', s[1]?.id ?? s[0]?.id ?? 'base'];
  return `import numpy as np
from viewer import surfaces, remote_layers, get, points, put, remove, tables, table, layers, data, put_table, put_points, put_holes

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
  let ok = false;
  try {
    ok = await runPython(code, write, boundInputs());
  } catch (err) {
    write(err instanceof Error ? err.message : String(err));
  }
  runs.push({ code, ok, at: new Date() });
  runCount.value = runs.length;
  state.value = 'ready';
}

function download(): void {
  const blob = new Blob([sessionScript(runs, props.ctx.host.datasetName)], { type: 'text/x-python' });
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
      EditorView.updateListener.of((u) => {
        if (u.docChanged) buffer.edited();
      }),
      themeSlot.of(props.ctx.theme.value === 'dark' ? oneDark : []),
      editableSlot.of(EditorView.editable.of(state.value !== 'loading')),
      Prec.highest(keymap.of([{ key: 'Shift-Enter', run: () => (void run(), true) }])),
    ],
  });
  buffer.takeRequest();
  takeRequest();
  write('Loading Python (Pyodide and NumPy, about 15 MB the first time)…');
  try {
    await loadPython(engine);
    state.value = 'ready';
    write('Ready. Shift+Enter runs the editor. Variables carry over between runs.');
  } catch (err) {
    state.value = 'failed';
    write(`Python could not load: ${err instanceof Error ? err.message : String(err)}`);
  }
});

watch(state, (s) => view?.dispatch({ effects: editableSlot.reconfigure(EditorView.editable.of(s !== 'loading')) }));

watch(
  () => props.ctx.theme.value,
  (t) => view?.dispatch({ effects: themeSlot.reconfigure(t === 'dark' ? oneDark : []) }),
);

onBeforeUnmount(() => {
  buffer.flush();
  view?.destroy();
});
</script>

<template>
  <section class="python" aria-label="Python">
    <header>
      <span class="state">{{ state === 'loading' ? 'loading…' : state === 'running' ? 'running…' : state === 'failed' ? 'unavailable' : '' }}</span>
      <select class="buffer" aria-label="Script" title="A saved script, or the scratch buffer" :value="openId ?? ''" @change="buffer.show(($event.target as HTMLSelectElement).value || null)">
        <option value="">Scratch</option>
        <option v-for="s in savedScripts" :key="s.id" :value="s.id">{{ s.script.label }}</option>
      </select>
      <button v-if="openId === null" type="button" title="Save the editor as a named script, listed under Scripts" @click="buffer.saveAs()">Save as…</button>
      <span v-if="boundBy" class="bound" :title="Object.entries(boundBy.inputs).map(([n, t]) => `${n} = ${t}`).join(', ')">inputs as in “{{ boundBy.label }}”</span>
      <span class="spacer"></span>
      <button type="button" :disabled="state !== 'ready'" title="Run the editor (Shift+Enter)" @click="run">Run</button>
      <button type="button" title="Load a script into the editor" @click="picker?.click()">Open script…</button>
      <button type="button" :disabled="runCount === 0" title="Download every run so far as a Python script" @click="download">
        Download script
      </button>
      <input ref="picker" type="file" accept=".py,text/x-python,text/plain" hidden @change="openScript" />
    </header>
    <div class="editor-wrap" :class="{ loading: state === 'loading' }" :aria-busy="state === 'loading'">
      <div ref="host" class="editor"></div>
      <div v-if="state === 'loading'" class="veil" role="status"><span class="spin" aria-hidden="true"></span>Loading Python…</div>
    </div>
    <pre ref="outputEl" class="output">{{ output }}</pre>
  </section>
</template>

<style scoped>
.python {
  height: 100%;
  box-sizing: border-box;
  display: grid;
  grid-template-columns: 3fr 2fr;
  grid-template-rows: auto 1fr;
  gap: 0.4rem 0.6rem;
  padding: 0.4rem 0.8rem 0.5rem;
  font-size: 0.85rem;
}
header {
  grid-column: 1 / -1;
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
  min-height: 0;
  overflow: auto;
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
}

.editor :deep(.cm-editor) {
  height: 100%;
}

.output {
  min-height: 0;
  margin: 0;
  padding: 0.4rem;
  overflow: auto;
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
  font-size: 0.8rem;
  white-space: pre-wrap;
}
.buffer {
  font: inherit;
  font-size: 0.8rem;
  max-width: 14rem;
}
.bound {
  font-size: 0.75rem;
  opacity: 0.75;
}
/* While the engine loads, the editor is greyed out and cannot be typed in. */
.editor-wrap {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

.editor-wrap > .editor {
  flex: 1;
}

.editor-wrap.loading > .editor {
  opacity: 0.45;
  filter: grayscale(1);
  pointer-events: none;
}

.veil {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.6rem;
  font-weight: 600;
  background: color-mix(in srgb, var(--zv-panel-bg, #fff) 35%, transparent);
  border-radius: 4px;
  cursor: progress;
}

.veil .spin {
  width: 1.1rem;
  height: 1.1rem;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: zv-spin 0.8s linear infinite;
}

@keyframes zv-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .veil .spin {
    animation-duration: 3s;
  }
}
</style>
