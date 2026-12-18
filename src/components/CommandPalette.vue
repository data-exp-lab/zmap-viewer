<script setup lang="ts">
/**
 * Every command the plugins offer, found by typing (fuzzy, over title, plugin and description),
 * with its key and button bindings. Arrow keys move, Enter runs, Escape closes.
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import fuzzysort from 'fuzzysort';
import type { PluginRegistry } from '../plugins/registry';
import type { ViewerContext } from '../plugins/types';
import Icon from './Icon.vue';

const props = defineProps<{ ctx: ViewerContext; registry: PluginRegistry }>();
const emit = defineEmits<{ close: [] }>();

/** Commands run lately, newest first, kept for this page only: they lead the list before typing. */
const recent: string[] = [];
const MAX_RECENT = 5;

interface Item {
  id: string;
  title: string;
  category: string;
  description: string;
  icon?: string;
  enabled: boolean;
  keys: string[];
  /** The plugin's place among the plugins: the viewer's own first. */
  order: number;
}

const query = ref('');
const active = ref(0);
const input = ref<HTMLInputElement | null>(null);
const list = ref<HTMLUListElement | null>(null);

const items = computed<Item[]>(() =>
  props.registry.allCommands(props.ctx).map(({ command, plugin }) => ({
    order: props.registry.plugins.indexOf(plugin),
    id: command.id,
    title: command.title,
    category: plugin.title,
    description: command.description ?? '',
    icon: command.icon,
    enabled: command.enabled?.(props.ctx) ?? true,
    keys: props.ctx.commands.triggers(command.id).map((t) => props.ctx.commands.label(t)),
  })),
);

const shown = computed<{ item: Item; title: (string | { mark: string })[] }[]>(() => {
  const q = query.value.trim();
  if (!q) {
    const rank = (i: Item): number => {
      const r = recent.indexOf(i.id);
      return r < 0 ? MAX_RECENT : r;
    };
    return [...items.value]
      .sort((a, b) => rank(a) - rank(b) || a.order - b.order || a.title.localeCompare(b.title))
      .map((item) => ({ item, title: [item.title] }));
  }
  const results = fuzzysort.go(q, items.value, { keys: ['title', 'category', 'description'], threshold: 0.3, limit: 50 });
  return results.map((r) => ({ item: r.obj, title: r[0].indexes.length ? r[0].highlight((mark) => ({ mark })) : [r.obj.title] }));
});

watch(query, () => (active.value = 0));
watch(active, (k) => void nextTick(() => list.value?.children[k]?.scrollIntoView({ block: 'nearest' })));

function run(item: Item | undefined): void {
  if (!item || !item.enabled) return;
  emit('close');
  const at = recent.indexOf(item.id);
  if (at >= 0) recent.splice(at, 1);
  recent.unshift(item.id);
  recent.length = Math.min(recent.length, MAX_RECENT);
  // After the palette closes, so a command that opens a dialog gets the focus.
  void nextTick(() => props.ctx.commands.run(item.id));
}

function onKey(e: KeyboardEvent): void {
  const n = shown.value.length;
  if (e.key === 'ArrowDown') active.value = n ? (active.value + 1) % n : 0;
  else if (e.key === 'ArrowUp') active.value = n ? (active.value - 1 + n) % n : 0;
  else if (e.key === 'Enter') run(shown.value[active.value]?.item);
  else if (e.key === 'Escape') emit('close');
  else return;
  e.preventDefault();
  e.stopPropagation();
}

onMounted(() => input.value?.focus());
</script>

<template>
  <div class="backdrop" @pointerdown.self="emit('close')">
    <div class="palette" role="dialog" aria-label="Command palette" @keydown="onKey">
      <input
        ref="input"
        v-model="query"
        type="text"
        placeholder="Type a command"
        aria-label="Command"
        role="combobox"
        aria-controls="palette-list"
        :aria-activedescendant="shown[active] ? `palette-${shown[active].item.id}` : undefined"
        aria-expanded="true"
        autocomplete="off"
        spellcheck="false"
      />
      <ul id="palette-list" ref="list" role="listbox">
        <li
          v-for="({ item, title }, k) in shown"
          :id="`palette-${item.id}`"
          :key="item.id"
          role="option"
          :aria-selected="k === active"
          :aria-disabled="!item.enabled"
          :class="{ active: k === active, disabled: !item.enabled }"
          :title="item.description"
          @pointermove="active = k"
          @click="run(item)"
        >
          <Icon v-if="item.icon" :name="item.icon" :size="14" class="icon" />
          <span v-else class="icon"></span>
          <span class="name">
            <span class="category">{{ item.category }}: </span>
            <template v-for="(part, i) in title" :key="i"><mark v-if="typeof part !== 'string'">{{ part.mark }}</mark><template v-else>{{ part }}</template></template>
          </span>
          <span class="keys">
            <kbd v-for="key in item.keys" :key="key">{{ key }}</kbd>
          </span>
        </li>
        <li v-if="shown.length === 0" class="empty">No command matches.</li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding-top: 12vh;
  background: rgb(0 0 0 / 20%);
}
.palette {
  width: min(36rem, 92vw);
  max-height: 60vh;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--zv-rule);
  border-radius: 8px;
  background: var(--zv-panel-bg);
  color: var(--zv-text);
  box-shadow: 0 8px 28px rgb(0 0 0 / 30%);
  overflow: hidden;
}
input {
  margin: 0.5rem;
  padding: 0.4rem 0.55rem;
  border: 1px solid var(--zv-rule);
  border-radius: 5px;
  background: var(--zv-page-bg);
  color: inherit;
  font: inherit;
  font-size: 0.9rem;
}
ul {
  list-style: none;
  margin: 0;
  padding: 0 0 0.4rem;
  overflow: auto;
}
li {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.3rem 0.8rem;
  font-size: 0.85rem;
  cursor: pointer;
}
li.active {
  background: var(--zv-active);
}
li.disabled {
  opacity: 0.5;
  cursor: default;
}
.icon {
  width: 14px;
  flex: none;
}
.name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.category {
  color: var(--zv-muted);
}
mark {
  background: none;
  color: var(--zv-accent);
  font-weight: 600;
}
.keys {
  display: flex;
  gap: 0.25rem;
}
kbd {
  padding: 0 0.3rem;
  border: 1px solid var(--zv-rule);
  border-radius: 3px;
  font-family: inherit;
  font-size: 0.72rem;
  color: var(--zv-muted);
  white-space: nowrap;
}
.empty {
  color: var(--zv-muted);
  cursor: default;
}
</style>
