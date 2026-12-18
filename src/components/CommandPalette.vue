<script lang="ts">
/** Commands run lately, newest first, for this page's life: they lead the list before typing. */
const recent: string[] = [];
const MAX_RECENT = 5;
</script>

<script setup lang="ts">
/**
 * Every command the plugins offer, found by typing (fuzzy, over title, plugin and description),
 * with its key and button bindings. Reka UI's dialog and listbox give it the focus trap, Escape,
 * arrow-key movement and the listbox semantics; the order is ours (recent first, then fuzzy score).
 */
import { computed, nextTick, ref } from 'vue';
import fuzzysort from 'fuzzysort';
import { DialogContent, DialogOverlay, DialogRoot, DialogTitle, ListboxContent, ListboxFilter, ListboxItem, ListboxRoot, VisuallyHidden } from 'reka-ui';
import type { PluginRegistry } from '../plugins/registry';
import type { ViewerContext } from '../plugins/types';
import Icon from './Icon.vue';

const props = defineProps<{ ctx: ViewerContext; registry: PluginRegistry }>();
const emit = defineEmits<{ close: [] }>();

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

function run(item: Item): void {
  if (!item.enabled) return;
  emit('close');
  const at = recent.indexOf(item.id);
  if (at >= 0) recent.splice(at, 1);
  recent.unshift(item.id);
  recent.length = Math.min(recent.length, MAX_RECENT);
  // After the palette closes, so a command that opens a dialog gets the focus.
  void nextTick(() => props.ctx.commands.run(item.id));
}
</script>

<template>
  <DialogRoot :open="true" @update:open="(open) => !open && emit('close')">
    <DialogOverlay class="backdrop" />
    <DialogContent class="palette" :aria-describedby="undefined">
      <VisuallyHidden><DialogTitle>Command palette</DialogTitle></VisuallyHidden>
      <ListboxRoot highlight-on-hover class="listbox">
        <ListboxFilter v-model="query" auto-focus class="filter" placeholder="Type a command" aria-label="Command" autocomplete="off" spellcheck="false" />
        <ListboxContent class="list">
          <ListboxItem
            v-for="{ item, title } in shown"
            :key="item.id"
            :value="item.id"
            :disabled="!item.enabled"
            class="item"
            :title="item.description"
            @select="run(item)"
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
          </ListboxItem>
          <p v-if="shown.length === 0" class="empty">No command matches.</p>
        </ListboxContent>
      </ListboxRoot>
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
.palette {
  position: absolute;
  z-index: 51;
  top: 12%;
  left: 50%;
  transform: translateX(-50%);
  width: min(36rem, calc(100% - 2rem));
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
.listbox {
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.filter {
  margin: 0.5rem;
  padding: 0.4rem 0.55rem;
  border: 1px solid var(--zv-rule);
  border-radius: 5px;
  background: var(--zv-page-bg);
  color: inherit;
  font: inherit;
  font-size: 0.9rem;
}
.list {
  margin: 0;
  padding: 0 0 0.4rem;
  overflow: auto;
}
.item {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.3rem 0.8rem;
  font-size: 0.85rem;
  cursor: pointer;
}
.item[data-highlighted] {
  background: var(--zv-active);
}
.item[data-disabled] {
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
  margin: 0;
  padding: 0.3rem 0.8rem;
  color: var(--zv-muted);
  font-size: 0.85rem;
}
</style>
