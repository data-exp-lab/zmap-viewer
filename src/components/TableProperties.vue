<script setup lang="ts">
/** A table picked in the layer tree: its name, size and columns, and what can be done with it. */
import { computed } from 'vue';
import type { EngineStatus } from '../scene/engine';
import type { TreeItem, ViewerContext } from '../plugins/types';

const props = defineProps<{ ctx: ViewerContext; table: EngineStatus['tables'][number] }>();

const ORIGINS = { put: 'opened or put in', derived: 'made by a modifier' } as const;
const item = computed<TreeItem>(() => ({ type: 'table', id: props.table.id }));
const columns = computed(() => props.ctx.engine()?.stackInput(props.table.id)?.table.columns ?? []);
const stacked = computed(() => Boolean(props.ctx.doc.value.stacks[props.table.id]?.length));

/** The tree menu's data entries, as buttons. */
const actions = computed(() =>
  props.ctx.itemMenu().filter((e) => e.section === 'data' && e.run && !e.submenu && (!e.when || e.when(item.value, props.ctx))),
);
const title = (e: (typeof actions.value)[number]): string => (typeof e.title === 'string' ? e.title : e.title(item.value, props.ctx));
</script>

<template>
  <section class="properties">
    <div class="titles">
      <h3>{{ table.label }}</h3>
      <span class="subtitle">table, {{ ORIGINS[table.origin] }}</span>
    </div>
    <p class="size">
      {{ table.rows.toLocaleString() }} rows, {{ table.columns }} columns<template v-if="stacked"> after its modifiers</template>
    </p>
    <details v-if="columns.length" class="columns">
      <summary>Its own columns</summary>
      <ul>
        <li v-for="c in columns" :key="c.name">
          <span>{{ c.name }}</span> <span class="type">{{ c.type === 'number' ? 'number' : 'text' }}</span>
        </li>
      </ul>
    </details>
    <div class="buttons">
      <button v-for="e in actions" :key="e.id" type="button" @click="e.run!(item, ctx)">{{ title(e) }}</button>
    </div>
  </section>
</template>

<style scoped>
.properties {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  margin-bottom: 0.6rem;
}

.titles {
  display: flex;
  flex-direction: column;
}

h3 {
  margin: 0;
  font-size: 0.95rem;
}

.subtitle,
.size {
  margin: 0;
  font-size: 0.75rem;
  color: var(--zv-muted);
}

.columns {
  font-size: 0.78rem;
}

.columns ul {
  margin: 0.2rem 0 0;
  padding-left: 1rem;
  max-height: 9rem;
  overflow-y: auto;
}

.type {
  color: var(--zv-muted);
  font-size: 0.72rem;
}

.buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3rem;
}
</style>
