<script setup lang="ts">
/** The commands plugins contribute, by group, and the settings. */
import { computed } from 'vue';
import type { PluginRegistry } from '../plugins/registry';
import type { CommandContribution, CommandGroup, ViewerContext } from '../plugins/types';
import Icon from './Icon.vue';

const props = defineProps<{ ctx: ViewerContext; registry: PluginRegistry }>();

const GROUPS: CommandGroup[] = ['file', 'view', 'tools'];
const groups = computed(() =>
  GROUPS.map((g) => props.registry.commands(props.ctx, g).filter((c) => c.toolbar !== false)).filter((commands) => commands.length > 0),
);
const enabled = (c: CommandContribution): boolean => c.enabled?.(props.ctx) ?? true;
/** The command's description and its first key binding. */
function tooltip(c: CommandContribution): string {
  const text = c.description ? `${c.title}: ${c.description}` : c.title;
  const key = props.ctx.commands.triggers(c.id).find((t) => t.startsWith('key:'));
  return key ? `${text} (${props.ctx.commands.label(key)})` : text;
}
const paletteKey = computed(() => {
  const key = props.ctx.commands.triggers('command-palette').find((t) => t.startsWith('key:'));
  return key ? props.ctx.commands.label(key) : '';
});

function run(c: CommandContribution): void {
  if (enabled(c)) void c.run(props.ctx);
}
</script>

<template>
  <header class="toolbar">
    <div class="title" :title="ctx.host.datasetName">
      <strong>zmap viewer</strong>
      <span class="dataset">{{ ctx.host.datasetName }}</span>
    </div>
    <div v-for="(commands, i) in groups" :key="i" class="group" role="group">
      <button
        v-for="c in commands"
        :key="c.id"
        type="button"
        class="command"
        :disabled="!enabled(c)"
        :title="tooltip(c)"
        :aria-label="c.title"
        :data-command="c.id"
        @click="run(c)"
      >
        <Icon v-if="c.icon" :name="c.icon" :size="16" />
        <span v-if="c.toolbar !== 'icon' || !c.icon" class="label">{{ c.title }}</span>
      </button>
    </div>
    <span class="spacer"></span>
    <p v-if="ctx.viewMessage.value" class="message" role="status" :title="ctx.viewMessage.value">{{ ctx.viewMessage.value }}</p>
    <button
      type="button"
      class="command"
      :title="paletteKey ? `Find and run any command (${paletteKey})` : 'Find and run any command'"
      data-command="command-palette"
      @click="ctx.commands.openPalette()"
    >
      <Icon name="command" :size="16" />
      <span class="label">Commands</span>
    </button>
    <button type="button" class="command" title="Settings" data-command="settings" @click="ctx.workspace.openSettings()">
      <Icon name="settings" :size="16" />
      <span class="label">Settings</span>
    </button>
  </header>
</template>

<style scoped>
.toolbar {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  height: 2.4rem;
  padding: 0 0.5rem;
  background: var(--zv-chrome-bg);
  border-bottom: 1px solid var(--zv-rule);
  font-size: 0.8rem;
  overflow: hidden;
}
.title {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
  /* "zmap viewer" stays whole; the dataset name gives way. */
  flex: 0 1 auto;
  min-width: 6.5rem;
  max-width: 18rem;
  margin-right: 0.5rem;
  white-space: nowrap;
  overflow: hidden;
}
.title strong {
  flex: none;
  font-size: 0.85rem;
  letter-spacing: 0.01em;
}
.dataset {
  color: var(--zv-muted);
  overflow: hidden;
  text-overflow: ellipsis;
}
.group {
  flex: none;
  display: flex;
  align-items: center;
  gap: 1px;
  padding: 0 0.35rem;
  border-left: 1px solid var(--zv-rule);
}
.command {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  height: 1.8rem;
  padding: 0 0.45rem;
  font: inherit;
  color: inherit;
  background: none;
  border: none;
  border-radius: 4px;
  cursor: pointer;
  white-space: nowrap;
}
.command:hover:not(:disabled) {
  background: var(--zv-hover);
}
.command:disabled {
  opacity: 0.4;
  cursor: default;
}
.spacer {
  flex: 1;
}
.message {
  flex: 0 1 24rem;
  min-width: 0;
  margin: 0;
  max-width: 24rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--zv-warn);
}
/* Narrow windows and notebook cells: icons only. */
@container workbench (max-width: 1200px) {
  .label {
    display: none;
  }
}
</style>
