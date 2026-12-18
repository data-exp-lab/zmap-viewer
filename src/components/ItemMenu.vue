<script setup lang="ts">
/**
 * The layer tree's right-click menu. Rows say what they are in `data-item` ("layer:<id>",
 * "group:<id>", "set:<id>", "script:<id>"); the entries come from plugins (`itemMenu`). A
 * right-click on a layer not selected selects it first, as file managers do.
 */
import { computed, ref } from 'vue';
import { useThemeRoot } from './themeRoot';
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
import { selectedTable } from './tableSelection';

const props = defineProps<{ ctx: ViewerContext }>();
const item = ref<TreeItem | null>(null);
const area = ref<HTMLElement | null>(null);
const themeRoot = useThemeRoot(area);

const TYPES = new Set<TreeItem['type']>(['layer', 'group', 'set', 'script', 'table']);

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
  if (type === 'table') {
    selectedTable.value = found.id;
    if (doc.selectedLayers.length) props.ctx.actions.set(['selectedLayers'], []);
  }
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
      <div ref="area" class="item-menu-area" @contextmenu.capture="onContextMenu">
        <slot />
      </div>
    </ContextMenuTrigger>
    <ContextMenuPortal :to="themeRoot">
      <ContextMenuContent v-if="sections.length" class="zv-menu" :collision-padding="8">
        <template v-for="(s, k) in sections" :key="s.section">
          <ContextMenuSeparator v-if="k > 0" class="zv-menu-separator" />
          <template v-for="e in s.entries" :key="e.id">
            <ContextMenuSub v-if="e.submenu">
              <ContextMenuSubTrigger class="zv-menu-item">{{ title(e) }} <span class="zv-menu-more">▸</span></ContextMenuSubTrigger>
              <ContextMenuPortal :to="themeRoot">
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
