<script setup lang="ts">
/**
 * What keys and SpaceMouse buttons run, for every command: add a binding by pressing it, take one
 * away, or go back to the defaults. Binding a key or button another command has moves it here.
 */
import { computed, onBeforeUnmount, ref } from 'vue';
import { isNavigationKey } from '@data-exp-lab/navigation';
import { buttonTrigger, hasCommandModifier, isMac, keysFromEvent, keyTrigger, parseTrigger } from '../../commands/bindings';
import { captureNextButton } from '../../commands/deviceButtons';
import type { ViewerContext } from '../../plugins/types';

const props = defineProps<{ ctx: ViewerContext }>();
const mac = isMac();

const filter = ref('');
/** The command waiting for a key or button press, and which. */
const capturing = ref<{ id: string; kind: 'key' | 'button' } | null>(null);
const note = ref('');

const commands = computed(() => {
  const q = filter.value.trim().toLowerCase();
  return props.ctx.commands
    .list()
    .filter((c) => !q || `${c.category} ${c.title} ${c.description}`.toLowerCase().includes(q))
    .sort((a, b) => a.category.localeCompare(b.category) || a.title.localeCompare(b.title));
});
// Read the bindings through the preferences so the list follows changes.
const triggers = (id: string): readonly string[] => (void props.ctx.preferences.value.bindings, props.ctx.commands.triggers(id));
const titleOf = (id: string | undefined): string => props.ctx.commands.list().find((c) => c.id === id)?.title ?? id ?? '';

function bind(trigger: string, id: string): void {
  const before = props.ctx.commands.commandFor(trigger);
  props.ctx.commands.bind(trigger, id);
  const label = props.ctx.commands.label(trigger);
  const parsed = parseTrigger(trigger);
  const moves =
    parsed?.kind === 'key' && !hasCommandModifier(parsed.keys) && isNavigationKey(parsed.keys.split('+').pop()!)
      ? ' It also moves the camera while the scene has the focus.'
      : '';
  note.value = before && before !== id ? `${label} now runs "${titleOf(id)}" instead of "${titleOf(before)}".${moves}` : `${label} runs "${titleOf(id)}".${moves}`;
}

// Keys: a capturing listener takes the press before the bindings see it.
function onCaptureKey(e: KeyboardEvent): void {
  if (capturing.value?.kind !== 'key') return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (e.code === 'Escape') {
    stopCapture();
    return;
  }
  const keys = keysFromEvent(e, mac);
  if (!keys) return;
  const id = capturing.value.id;
  stopCapture();
  bind(keyTrigger(keys), id);
}

let cancelButton: (() => void) | null = null;
function startCapture(id: string, kind: 'key' | 'button'): void {
  stopCapture();
  note.value = '';
  capturing.value = { id, kind };
  if (kind === 'key') {
    window.addEventListener('keydown', onCaptureKey, true);
    return;
  }
  const next = captureNextButton();
  cancelButton = next.cancel;
  void next.press.then((press) => {
    if (!press || capturing.value?.id !== id) return;
    stopCapture();
    bind(buttonTrigger(press.button), id);
  });
}
function stopCapture(): void {
  window.removeEventListener('keydown', onCaptureKey, true);
  cancelButton?.();
  cancelButton = null;
  capturing.value = null;
}
onBeforeUnmount(stopCapture);

function remove(trigger: string): void {
  props.ctx.commands.bind(trigger, null);
  note.value = `${props.ctx.commands.label(trigger)} runs nothing now.`;
}
function reset(): void {
  stopCapture();
  props.ctx.commands.resetBindings();
  note.value = 'Back to the default shortcuts and buttons.';
}
</script>

<template>
  <div class="rows">
    <p class="note">
      Keys without Ctrl, {{ mac ? '⌘' : 'Cmd' }} or Alt do nothing while you type in a field. SpaceMouse buttons work once the device is connected
      (the 3D mouse button by the compass). The command palette lists every command with its shortcuts.
    </p>
    <div class="tools">
      <input v-model="filter" type="search" placeholder="Find a command" aria-label="Find a command" />
      <button type="button" @click="reset">Reset all</button>
    </div>
    <p v-if="note" class="note status" role="status">{{ note }}</p>
    <table>
      <tbody>
        <tr v-for="c in commands" :key="c.id" :title="c.description">
          <th scope="row">
            <span class="category">{{ c.category }}:</span> {{ c.title }}
          </th>
          <td class="bindings">
            <span v-for="t in triggers(c.id)" :key="t" class="binding">
              <kbd>{{ ctx.commands.label(t) }}</kbd>
              <button type="button" class="remove" :aria-label="`Remove ${ctx.commands.label(t)}`" @click="remove(t)">×</button>
            </span>
            <template v-if="capturing?.id === c.id">
              <span class="waiting">{{ capturing.kind === 'key' ? 'Press keys (Esc cancels)…' : 'Press a SpaceMouse button…' }}</span>
              <button type="button" class="link" @click="stopCapture">Cancel</button>
            </template>
            <template v-else>
              <button type="button" class="link" title="Add a key binding" @click="startCapture(c.id, 'key')">+ key</button>
              <button type="button" class="link" title="Add a SpaceMouse button" @click="startCapture(c.id, 'button')">+ button</button>
            </template>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped src="./settings.css"></style>
<style scoped>
.tools {
  display: flex;
  gap: 0.5rem;
}
.tools input {
  flex: 1;
  max-width: 20rem;
}
.status {
  color: var(--zv-text);
}
table {
  border-collapse: collapse;
  font-size: 0.82rem;
}
th,
td {
  padding: 0.25rem 0.5rem 0.25rem 0;
  border-bottom: 1px solid var(--zv-rule);
  text-align: left;
  vertical-align: top;
}
th {
  font-weight: normal;
  min-width: 14rem;
}
.category {
  color: var(--zv-muted);
}
.bindings {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.3rem;
}
.binding {
  display: inline-flex;
  align-items: center;
}
kbd {
  padding: 0 0.3rem;
  border: 1px solid var(--zv-rule);
  border-radius: 3px;
  font-family: inherit;
  font-size: 0.75rem;
  white-space: nowrap;
}
button.remove,
button.link {
  background: none;
  border: none;
  padding: 0 0.2rem;
  cursor: pointer;
  font: inherit;
}
button.remove {
  color: var(--zv-muted);
}
button.link {
  color: var(--zv-link);
  font-size: 0.78rem;
}
.waiting {
  color: var(--zv-accent);
  font-size: 0.78rem;
}
</style>
