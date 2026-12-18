<script setup lang="ts">
/** The layer list, and below it the properties of the selected layers. */
import LayerList from '../LayerList.vue';
import ItemMenu from '../ItemMenu.vue';
import { renameGroup } from '../../model/layerGroups';
import { renameScript } from '../../model/scripts';
import { openScript } from '../scriptBuffer';
import LayerProperties from '../LayerProperties.vue';
import type { ViewerContext } from '../../plugins/types';
import { computed, watch } from 'vue';
import StackEditor from '../StackEditor.vue';
import TableProperties from '../TableProperties.vue';
import { selectedTable } from '../tableSelection';

const props = defineProps<{ ctx: ViewerContext }>();

/** The one points layer selected, which a modifier stack can go on. */
const stackLayer = computed(() => {
  const ids = props.ctx.doc.value.selectedLayers;
  if (ids.length !== 1) return null;
  const layer = props.ctx.status.value?.layers.find((l) => l.id === ids[0]);
  return layer?.kind === 'points' ? layer : null;
});

/** The table picked in the tree, while it is there and no layer is selected. */
const table = computed(() => {
  if (!selectedTable.value || props.ctx.doc.value.selectedLayers.length) return null;
  return props.ctx.status.value?.tables.find((t) => t.id === selectedTable.value) ?? null;
});

watch(
  () => props.ctx.doc.value.selectedLayers,
  (ids) => {
    if (ids.length) selectedTable.value = null;
  },
);

async function renameScriptPrompt(id: string): Promise<void> {
  const s = props.ctx.doc.value.scripts[id];
  if (!s) return;
  const label = await props.ctx.commands.prompt({ title: 'Rename the script', value: s.label, ok: 'Rename', validate: (v) => (v.trim() ? '' : 'A script needs a name.') });
  if (label !== null) props.ctx.actions.apply(renameScript(props.ctx.doc.value, id, label));
}

async function rename(groupId: string): Promise<void> {
  const group = props.ctx.doc.value.groups.find((g) => g.id === groupId);
  if (!group) return;
  const label = await props.ctx.commands.prompt({
    title: 'Rename the group',
    value: group.label,
    ok: 'Rename',
    validate: (v) => (v.trim() ? '' : 'A group needs a name.'),
  });
  if (label !== null) props.ctx.actions.apply(renameGroup(props.ctx.doc.value, groupId, label));
}
</script>

<template>
  <div v-if="ctx.status.value" class="layers-panel">
    <p v-if="ctx.status.value.datumWarning" class="warning">{{ ctx.status.value.datumWarning }}</p>
    <details v-if="ctx.host.skippedFiles.length" class="warning">
      <summary>{{ ctx.host.skippedFiles.length }} file(s) skipped (not ZMAP)</summary>
      <ul>
        <li v-for="s in ctx.host.skippedFiles" :key="s.name">{{ s.name }}: {{ s.error }}</li>
      </ul>
    </details>
    <p v-if="ctx.status.value.ignoredIds.length" class="warning">
      The view names {{ ctx.status.value.ignoredIds.length }} layer(s) this dataset does not have:
      {{ ctx.status.value.ignoredIds.join(', ') }}
    </p>
    <ItemMenu :ctx="ctx">
    <LayerList
      :doc="ctx.doc.value"
      :status="ctx.status.value"
      @apply="ctx.actions.apply"
      @rename="rename"
      @open-script="(id: string) => openScript(ctx, id)"
      @rename-script="renameScriptPrompt"
    />
    </ItemMenu>
    <div class="divider"></div>
    <template v-if="ctx.doc.value.selectedLayers.length">
      <LayerProperties :doc="ctx.doc.value" :status="ctx.status.value" :sources="ctx.host.sources" :actions="ctx.actions" />
      <StackEditor v-if="stackLayer" :key="stackLayer.id" :ctx="ctx" :item="stackLayer.id" kind="points" />
    </template>
    <template v-else-if="table">
      <TableProperties :ctx="ctx" :table="table" />
      <StackEditor :key="table.id" :ctx="ctx" :item="table.id" kind="table" />
    </template>
    <p v-else class="hint">Select a layer to see its properties. Ctrl-click or Shift-click to select several.</p>
  </div>
</template>

<style scoped>
.layers-panel {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}
.warning {
  margin: 0;
  color: var(--zv-warn);
}
.divider {
  border-top: 1px solid var(--zv-rule);
}
.hint {
  margin: 0;
  color: var(--zv-muted);
}
</style>
