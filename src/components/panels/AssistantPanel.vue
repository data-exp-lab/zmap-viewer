<script setup lang="ts">
/**
 * The assistant: a chat whose tools act on the viewer. Compiled in only with `VITE_ASSISTANT=1`;
 * this panel (and the AI SDK) loads when it first opens.
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useChat } from '@ai-sdk/vue';
import { getToolName, isTextUIPart, isToolUIPart, type UIMessage } from 'ai';
import { cellValue, fromArrow } from '@data-exp-lab/tables';
import documentSchema from '../../../schemas/viewer-document.schema.json?raw';
import { assistantTransport } from '../../assistant/agent';
import { assistantConfig } from '../../assistant/config';
import { keepModel, savedModel } from '../../assistant/credentials';
import { endpointFetch, explainError, listModels } from '../../assistant/endpoint';
import { assistantTools, type AssistantHost } from '../../assistant/tools';
import { layerTables } from '../../data/layerTables';
import { DocumentError } from '../../model/document';
import type { ViewerContext } from '../../plugins/types';
import { tablesFor } from '../../sql/catalog';
import { sharedDatabase } from '../../sql/shared';

const props = defineProps<{ ctx: ViewerContext }>();

const config = assistantConfig();

const host: AssistantHost = {
  doc: () => props.ctx.store.doc,
  status: () => props.ctx.status.value,
  apply(changes) {
    try {
      props.ctx.store.apply(changes, 'assistant');
      return null;
    } catch (err) {
      if (err instanceof DocumentError) return err.message;
      throw err;
    }
  },
  commands: () => props.ctx.commands.list(),
  runCommand: (id) => props.ctx.commands.run(id),
  tables() {
    const engine = props.ctx.engine();
    return engine ? layerTables(engine.tableSource()) : [];
  },
  async sql(query, limit) {
    if (!props.ctx.pluginEnabled('sql')) throw new Error('The SQL plugin is off; the person can turn it on in the settings.');
    const database = await sharedDatabase();
    await database.sync(tablesFor(this.tables(), query, database.names));
    const table = await fromArrow(await database.run(new Map(), {}, query));
    const shown = Math.min(limit, table.rows);
    const rows: unknown[][] = [];
    for (let i = 0; i < shown; i++) rows.push(table.columns.map((c) => cellValue(c, i)));
    return { columns: table.columns.map((c) => c.name), rows, total: table.rows };
  },
  schema: () => documentSchema,
};

/** The person's own API key, in `key` builds: in memory only, so a reload asks again. */
let heldKey: string | null = null;
const key = ref(false);
const keyDraft = ref('');
const model = ref(config.model || savedModel(config.url));
/** The endpoint's models, when the build names none; null until listed. */
const models = ref<string[] | null>(null);
const modelsError = ref('');
const signedIn = computed(() => config.auth === 'gateway' || key.value);
const ready = computed(() => signedIn.value && model.value !== '');

const chat = useChat({ transport: assistantTransport(config, assistantTools(host), () => model.value, () => heldKey) });

async function loadModels(): Promise<void> {
  if (config.model || !signedIn.value) return;
  modelsError.value = '';
  try {
    const ids = await listModels(config, endpointFetch(config, () => heldKey));
    models.value = ids;
    if (!ids.includes(model.value)) model.value = ids.length === 1 ? ids[0] : '';
    if (!ids.length) modelsError.value = 'The endpoint lists no models for you.';
  } catch (err) {
    models.value = null;
    modelsError.value = `Could not list the models: ${explainError(err)}`;
  }
}

function useKey(): void {
  heldKey = keyDraft.value.trim() || null;
  key.value = heldKey !== null;
  keyDraft.value = '';
  void loadModels();
}

function forgetKey(): void {
  void chat.stop();
  heldKey = null;
  key.value = false;
  models.value = null;
}

watch(model, (m) => {
  if (!config.model) keepModel(config.url, m);
});
onMounted(() => void loadModels());

const draft = ref('');
const busy = computed(() => chat.status.value === 'submitted' || chat.status.value === 'streaming');
const where = computed(() => {
  try {
    return new URL(config.url, location.href).host || config.url;
  } catch {
    return config.url;
  }
});

/** The undo step each question's changes became, by the id of the person's message. */
const steps = ref(new Map<string, number>());

async function send(): Promise<void> {
  const text = draft.value.trim();
  if (!text || busy.value || !ready.value) return;
  draft.value = '';
  const store = props.ctx.store;
  const label = `Assistant: ${text.length > 60 ? `${text.slice(0, 57)}…` : text}`;
  // Everything the assistant changes while answering is one step of undo.
  const end = store.beginGroup('assistant', label);
  try {
    await chat.sendMessage({ text });
  } finally {
    end();
    const asked = [...chat.messages.value].reverse().find((m) => m.role === 'user');
    const step = store.lastStep;
    if (asked && step?.origin === 'assistant' && step.label === label) steps.value = new Map(steps.value).set(asked.id, step.id);
  }
}

/** Whether this question's changes are the last step, which undo would take back. */
function canUndo(messageId: string): boolean {
  const id = steps.value.get(messageId);
  // Reading the document looks again after every change.
  return id !== undefined && props.ctx.doc.value !== null && props.ctx.store.lastStep?.id === id;
}

function undoAnswer(): void {
  if (!props.ctx.store.undo()) props.ctx.actions.say('Those changes can no longer be undone: what they changed is gone.');
}

function onKey(e: KeyboardEvent): void {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    void send();
  }
}

function clear(): void {
  void chat.stop();
  chat.messages.value = [];
  steps.value = new Map();
  chat.clearError();
}

type Part = UIMessage['parts'][number];

function toolLabel(part: Part): string {
  return isToolUIPart(part) ? getToolName(part).replace(/_/g, ' ') : '';
}

function toolState(part: Part): string {
  if (!isToolUIPart(part)) return '';
  if (part.state === 'output-available') return 'done';
  if (part.state === 'output-error') return 'failed';
  if (part.state === 'output-denied') return 'refused';
  return 'running…';
}

function json(value: unknown): string {
  const text = JSON.stringify(value, null, 1) ?? '';
  return text.length > 4000 ? `${text.slice(0, 4000)}…` : text;
}

const log = ref<HTMLElement | null>(null);
watch(
  () => chat.messages.value,
  async () => {
    await nextTick();
    log.value?.scrollTo({ top: log.value.scrollHeight });
  },
  { deep: true },
);
</script>

<template>
  <div class="assistant-panel">
    <div class="head">
      <span class="where" :title="`${config.url} · ${model}`">
        Messages, and the data the assistant reads, go to <strong>{{ where }}</strong><template v-if="config.model"> ({{ config.model }})</template><template v-if="key">, with your key</template>.
      </span>
      <select v-if="!config.model && models?.length" v-model="model" class="model" aria-label="Model">
        <option value="" disabled>Choose a model…</option>
        <option v-for="m in models" :key="m" :value="m">{{ m }}</option>
      </select>
      <button v-if="key" type="button" class="quiet" title="Forget the key in this tab" @click="forgetKey">Forget key</button>
      <button v-if="chat.messages.value.length" type="button" class="quiet" @click="clear">Clear</button>
    </div>

    <div ref="log" class="log" aria-live="polite">
      <form v-if="!signedIn" class="key" @submit.prevent="useKey">
        <label>
          Your API key for <strong>{{ where }}</strong>
          <input v-model="keyDraft" type="password" autocomplete="off" spellcheck="false" placeholder="sk_…" />
        </label>
        <button type="submit" :disabled="!keyDraft.trim()">Use key</button>
        <p class="note">
          Make one in your profile on {{ where }} (on Lumen: Profile → API Keys), with a short expiry. It is held in this page's memory only, until you reload, close it or
          forget it, and sent only to {{ where }}. It is never stored or saved in views or links. Only run Python or open views you trust while it is held: code in the page can reach it.
        </p>
      </form>
      <p v-else-if="modelsError" class="bad">{{ modelsError }} <button type="button" class="quiet" @click="loadModels">Try again</button></p>
      <p v-else-if="!model && !config.model && models === null" class="note">Listing the models…</p>
      <p v-else-if="!model" class="note">Choose a model above.</p>
      <p v-else-if="!chat.messages.value.length" class="note">
        Ask about the data or the view: “Which samples have the most gold?”, “Hide the images and exaggerate 40×”, “Colour the samples by lithology”.
      </p>
      <div v-for="(m, i) in chat.messages.value" :key="m.id" class="message" :class="m.role">
        <template v-for="(part, k) in m.parts" :key="k">
          <p v-if="isTextUIPart(part) && part.text" class="text">{{ part.text }}</p>
          <details v-else-if="isToolUIPart(part)" class="tool" :class="part.state">
            <summary>
              <span class="tool-name">{{ toolLabel(part) }}</span>
              <span class="tool-state">{{ toolState(part) }}</span>
            </summary>
            <pre v-if="part.input !== undefined">{{ json(part.input) }}</pre>
            <pre v-if="part.state === 'output-available'">{{ json(part.output) }}</pre>
            <pre v-if="part.state === 'output-error'" class="bad">{{ part.errorText }}</pre>
          </details>
        </template>
        <button v-if="m.role === 'assistant' && chat.messages.value[i - 1]?.role === 'user' && canUndo(chat.messages.value[i - 1].id)" type="button" class="quiet undo-answer" title="Take back what the assistant changed for this (Ctrl+Z)" @click="undoAnswer">
          Undo its changes
        </button>
      </div>
      <p v-if="chat.error.value" class="bad">{{ chat.error.value.message }}</p>
    </div>

    <form class="ask" @submit.prevent="void send()">
      <textarea v-model="draft" rows="2" placeholder="Ask the assistant… (Enter sends, Shift+Enter for a new line)" :disabled="!ready" @keydown="onKey" />
      <button v-if="busy" type="button" @click="chat.stop()">Stop</button>
      <button v-else type="submit" :disabled="!draft.trim() || !ready">Send</button>
    </form>
  </div>
</template>

<style scoped>
.assistant-panel {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  gap: 0.4rem;
  height: 100%;
  min-height: 0;
  box-sizing: border-box;
  padding: 0.35rem 0.5rem;
  font-size: 0.8rem;
}

.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  color: var(--zv-muted);
  font-size: 0.72rem;
}

.where {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.log {
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.note {
  margin: 0;
  color: var(--zv-muted);
}

.key {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 0.4rem;
  max-width: 40rem;
}

.key label {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  flex: 1;
}

.key input,
.model {
  font: inherit;
  color: var(--zv-text);
  background: var(--zv-field, transparent);
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
  padding: 0.2rem 0.4rem;
}

.model {
  font-size: 0.72rem;
  max-width: 16rem;
}

.message {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  max-width: 52rem;
}

.message.user {
  align-self: flex-end;
}

.message.user .text {
  background: var(--zv-hover, rgba(127, 127, 127, 0.15));
  border-radius: 6px;
  padding: 0.3rem 0.55rem;
}

.text {
  margin: 0;
  white-space: pre-wrap;
  line-height: 1.4;
}

.tool {
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
  padding: 0.15rem 0.45rem;
  font-size: 0.74rem;
}

.tool summary {
  display: flex;
  gap: 0.5rem;
  cursor: pointer;
}

.tool-name {
  font-family: var(--zv-mono, ui-monospace, monospace);
}

.tool-state {
  color: var(--zv-muted);
}

.tool.output-error .tool-state,
.bad {
  color: var(--zv-danger, #d9534f);
}

pre {
  margin: 0.25rem 0;
  max-height: 12rem;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 0.72rem;
}

.ask {
  display: flex;
  gap: 0.4rem;
  align-items: stretch;
}

textarea {
  flex: 1;
  resize: none;
  font: inherit;
  color: var(--zv-text);
  background: var(--zv-field, transparent);
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
  padding: 0.3rem 0.45rem;
}

button {
  font: inherit;
  padding: 0.15rem 0.7rem;
  color: var(--zv-text);
  background: none;
  border: 1px solid var(--zv-rule);
  border-radius: 4px;
  cursor: pointer;
}

button:disabled {
  opacity: 0.5;
  cursor: default;
}

button.quiet {
  padding: 0.05rem 0.45rem;
  font-size: 0.72rem;
}

.undo-answer {
  align-self: flex-start;
}
</style>
