<script setup lang="ts">
/**
 * The layer tree's right-click menu. Rows say what they are in `data-item` ("layer:<id>",
 * "group:<id>", "set:<id>", "script:<id>"); the entries come from plugins (`itemMenu`). A
 * right-click on a layer not selected selects it first, as file managers do.
 */
import { computed, ref } from 'vue';
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuPortal,
  ContextMenuRoot,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from 'reka-ui';
import type { ItemMenuEntry, TreeItem, ViewerContext } from '../plugins/types';
import { itemLayers } from '../plugins/itemMenu';

const props = defineProps<{ ctx: ViewerContext }>();
const item = ref<TreeItem | null>(null);

const TYPES = new Set<TreeItem['type']>(['layer', 'group', 'set', 'script']);

function onContextMenu(e: MouseEvent): void {
  const row = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-item]');
  const raw = row?.dataset.item ?? '';
  const at = raw.indexOf(':');
  const type = raw.slice(0, at) as TreeItem['type'];
  if (at < 0 || !TYPES.has(type)) {
    item.value = null;
    // No menu off the rows: the browser's own is not wanted either.
    e.preventDefault();
    return;
  }
  const found: TreeItem = { type, id: raw.slice(at + 1) };
  item.value = found;
  const doc = props.ctx.doc.value;
  if (type === 'layer' && !doc.selectedLayers.includes(found.id)) props.ctx.actions.set(['selectedLayers'], [found.id]);
  if (type === 'group' || type === 'set') props.ctx.actions.set(['selectedLayers'], itemLayers(found, props.ctx));
}

/** The entries offered for the item, in sections. */
const sections = computed(() => {
  const it = item.value;
  if (!it) return [];
  const out: { section: string; entries: ItemMenuEntry[] }[] = [];
  for (const e of props.ctx.itemMenu()) {
    if (e.when && !e.when(it, props.ctx)) continue;
    const last = out.at(-1);
    if (last?.section === e.section) last.entries.push(e);
    else out.push({ section: e.section, entries: [e] });
  }
  return out;
});

const title = (e: ItemMenuEntry): string => (typeof e.title === 'string' ? e.title : item.value ? e.title(item.value, props.ctx) : '');
const submenu = (e: ItemMenuEntry) => (item.value && e.submenu ? e.submenu(item.value, props.ctx) : []);

async function run(e: ItemMenuEntry): Promise<void> {
  if (!item.value || !e.run) return;
  try {
    await e.run(item.value, props.ctx);
  } catch (err) {
    console.error(err);
  }
}
</script>

<template>
  <ContextMenuRoot :modal="false">
    <ContextMenuTrigger as-child>
      <div class="item-menu-area" @contextmenu.capture="onContextMenu">
        <slot />
      </div>
    </ContextMenuTrigger>
    <ContextMenuPortal>
      <ContextMenuContent v-if="sections.length" class="zv-menu" :collision-padding="8">
        <template v-for="(s, k) in sections" :key="s.section">
          <ContextMenuSeparator v-if="k > 0" class="zv-menu-separator" />
          <template v-for="e in s.entries" :key="e.id">
            <ContextMenuSub v-if="e.submenu">
              <ContextMenuSubTrigger class="zv-menu-item">{{ title(e) }} <span class="zv-menu-more">▸</span></ContextMenuSubTrigger>
              <ContextMenuPortal>
                <ContextMenuSubContent class="zv-menu" :side-offset="2">
                  <ContextMenuItem v-for="c in submenu(e)" :key="c.id" class="zv-menu-item" @select="c.run()">{{ c.title }}</ContextMenuItem>
                </ContextMenuSubContent>
              </ContextMenuPortal>
            </ContextMenuSub>
            <ContextMenuItem v-else class="zv-menu-item" :class="{ danger: e.section === 'remove' }" @select="run(e)">{{ title(e) }}</ContextMenuItem>
          </template>
        </template>
      </ContextMenuContent>
    </ContextMenuPortal>
  </ContextMenuRoot>
</template>

<style>
/* Not scoped: the menu is portalled out of the component. */
.zv-menu {
  min-width: 11rem;
  padding: 0.25rem;
  background: var(--zv-panel-bg, #fff);
  color: var(--zv-text, inherit);
  border: 1px solid var(--zv-rule, rgba(128, 128, 128, 0.35));
  border-radius: 6px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.18);
  font-size: 0.82rem;
  z-index: 1000;
}

.zv-menu-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.3rem 0.6rem;
  border-radius: 4px;
  cursor: default;
  outline: none;
  user-select: none;
}

.zv-menu-item[data-highlighted] {
  background: var(--zv-hover, rgba(80, 130, 220, 0.15));
}

.zv-menu-item.danger {
  color: var(--zv-error, #c0392b);
}

.zv-menu-separator {
  height: 1px;
  margin: 0.25rem 0.2rem;
  background: var(--zv-rule, rgba(128, 128, 128, 0.35));
}

.zv-menu-more {
  opacity: 0.6;
}
</style>
