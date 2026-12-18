/** The layer tree's right-click menu: the entries the core, SQL and Python plugins contribute. */
import { layerTables, type LayerTable } from '../data/layerTables';
import { renameGroup, ungroup } from '../model/layerGroups';
import { deleteScript, renameScript } from '../model/scripts';
import { addStep, copyStack } from '../model/stacks';
import { selectedTable } from '../components/tableSelection';
import { tableToCsv } from '../modifiers/output';
import { sqlIdentifier } from '../sql/catalog';
import { requestEditor } from '../components/editorRequests';
import { openScript } from '../components/scriptBuffer';
import type { ItemMenuEntry, TreeItem, ViewerContext } from './types';

/** The layers an item stands for: a selected layer stands for the whole selection. */
export function itemLayers(item: TreeItem, ctx: ViewerContext): string[] {
  const doc = ctx.doc.value;
  const layers = ctx.status.value?.layers ?? [];
  switch (item.type) {
    case 'layer':
      return doc.selectedLayers.includes(item.id) ? [...doc.selectedLayers] : [item.id];
    case 'group':
      return doc.groups.find((g) => g.id === item.id)?.layers ?? [];
    case 'set':
      return layers.filter((l) => l.group?.id === item.id).map((l) => l.id);
    default:
      return [];
  }
}

/** The hole set or layer an item's data is: a hole's set, otherwise the layer. */
function dataId(item: TreeItem, ctx: ViewerContext): string | null {
  if (item.type === 'set' || item.type === 'table') return item.id;
  if (item.type !== 'layer') return null;
  const layer = ctx.status.value?.layers.find((l) => l.id === item.id);
  return layer?.kind === 'hole' ? (layer.group?.id ?? layer.id) : item.id;
}

/** The tables of an item's data (a hole set's every table), most useful first. */
export function itemTables(item: TreeItem, ctx: ViewerContext): LayerTable[] {
  const engine = ctx.engine();
  const id = dataId(item, ctx);
  if (!engine || id === null) return [];
  const layers = ctx.status.value?.layers ?? [];
  const members = new Set(layers.filter((l) => l.id === id || l.group?.id === id).map((l) => l.id));
  const rank = (t: LayerTable): number => (/_lithology(_\d+)?$/.test(t.name) ? 0 : /_header(_\d+)?$/.test(t.name) ? 2 : 1);
  return layerTables(engine.tableSource())
    .filter((t) => members.has(t.layer) || t.layer === id)
    .sort((a, b) => rank(a) - rank(b));
}

const originOf = (id: string, ctx: ViewerContext) => ctx.status.value?.layers.find((l) => l.id === id)?.origin;
const isPut = (item: TreeItem, ctx: ViewerContext): boolean =>
  item.type === 'table'
    ? ctx.status.value?.tables.find((t) => t.id === item.id)?.origin === 'put'
    : item.type === 'set' ? itemLayers(item, ctx).every((id) => originOf(id, ctx) === 'put') && itemLayers(item, ctx).length > 0 : item.type === 'layer' && originOf(item.id, ctx) === 'put';

function select(ctx: ViewerContext, ids: string[]): void {
  ctx.actions.set(['selectedLayers'], ids);
}

function download(name: string, text: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

/**
 * The items a modifier stack entry acts on: a table, or the points layers among those a layer
 * stands for (a selected layer stands for the selection).
 */
export function stackItems(item: TreeItem, ctx: ViewerContext): { id: string; kind: 'points' | 'table' }[] {
  if (item.type === 'table') return [{ id: item.id, kind: 'table' }];
  if (item.type !== 'layer') return [];
  const layers = ctx.status.value?.layers ?? [];
  return itemLayers(item, ctx)
    .filter((id) => layers.find((l) => l.id === id)?.kind === 'points')
    .map((id) => ({ id, kind: 'points' as const }));
}

/** Shows an item's properties, where its stack is. */
function showItem(item: TreeItem, ctx: ViewerContext): void {
  if (item.type === 'table') {
    selectedTable.value = item.id;
    if (ctx.doc.value.selectedLayers.length) ctx.actions.set(['selectedLayers'], []);
  }
  ctx.workspace.open('layers');
}

export const CORE_ITEM_MENU: ItemMenuEntry[] = [
  {
    id: 'open-script',
    title: 'Open',
    section: 'view',
    when: (item) => item.type === 'script',
    run: (item, ctx) => openScript(ctx, item.id),
  },
  {
    id: 'toggle-visible',
    title: (item, ctx) => (itemLayers(item, ctx).every((id) => ctx.doc.value.layers[id]?.visible) ? 'Hide' : 'Show'),
    section: 'view',
    when: (item, ctx) => itemLayers(item, ctx).length > 0,
    run: (item, ctx) => {
      const ids = itemLayers(item, ctx);
      const show = !ids.every((id) => ctx.doc.value.layers[id]?.visible);
      ctx.actions.apply(ids.filter((id) => id in ctx.doc.value.layers).map((id) => ({ path: ['layers', id, 'visible'], value: show })));
    },
  },
  {
    id: 'zoom-to',
    title: 'Zoom to',
    section: 'view',
    when: (item, ctx) => itemLayers(item, ctx).length > 0,
    run: (item, ctx) => {
      select(ctx, itemLayers(item, ctx));
      ctx.commands.run('frame-selection');
    },
  },
  {
    id: 'rename',
    title: 'Rename…',
    section: 'edit',
    when: (item, ctx) => item.type === 'group' || item.type === 'script' || (item.type === 'layer' && item.id in ctx.doc.value.fetched),
    run: async (item, ctx) => {
      const doc = ctx.doc.value;
      const current = item.type === 'group' ? doc.groups.find((g) => g.id === item.id)?.label : item.type === 'script' ? doc.scripts[item.id]?.label : doc.fetched[item.id]?.label;
      const label = await ctx.commands.prompt({ title: 'Rename', value: current ?? '', ok: 'Rename', validate: (v) => (v.trim() ? '' : 'A name cannot be empty.') });
      if (label === null) return;
      const now = ctx.doc.value;
      if (item.type === 'group') ctx.actions.apply(renameGroup(now, item.id, label));
      else if (item.type === 'script') ctx.actions.apply(renameScript(now, item.id, label));
      else ctx.actions.set(['fetched', item.id, 'label'], label.trim().slice(0, 200));
    },
  },
  {
    id: 'group',
    title: 'Group selection',
    section: 'edit',
    when: (item) => item.type === 'layer',
    run: (item, ctx) => {
      select(ctx, itemLayers(item, ctx));
      ctx.commands.run('group-selection');
    },
  },
  {
    id: 'ungroup',
    title: 'Ungroup',
    section: 'edit',
    when: (item, ctx) => item.type === 'group' || (item.type === 'layer' && ctx.doc.value.groups.some((g) => g.layers.includes(item.id))),
    run: (item, ctx) => {
      const doc = ctx.doc.value;
      const ids = item.type === 'group' ? [item.id] : doc.groups.filter((g) => g.layers.includes(item.id)).map((g) => g.id);
      ctx.actions.apply(ungroup(doc, ids));
    },
  },
  {
    id: 'add-modifier',
    title: (item, ctx) => (stackItems(item, ctx).length > 1 ? `Add modifier to ${stackItems(item, ctx).length}` : 'Add modifier'),
    section: 'edit',
    order: 50,
    when: (item, ctx) => stackItems(item, ctx).length > 0 && ctx.stackSteps().length > 0,
    submenu: (item, ctx) => {
      const targets = stackItems(item, ctx);
      return ctx
        .stackSteps()
        .filter((t) => targets.every((x) => t.kinds.includes(x.kind)))
        .map((t) => ({
          id: t.id,
          title: t.title,
          run: () => {
            let doc = ctx.doc.value;
            for (const x of targets) {
              ctx.actions.apply(addStep(doc, x.id, t.id).changes);
              doc = ctx.doc.value;
            }
            showItem(item, ctx);
          },
        }));
    },
  },
  {
    id: 'copy-modifiers',
    title: 'Copy modifiers to the selection',
    section: 'edit',
    order: 51,
    when: (item, ctx) =>
      item.type === 'layer' && Boolean(ctx.doc.value.stacks[item.id]?.length) && stackItems(item, ctx).some((x) => x.id !== item.id),
    run: (item, ctx) => {
      ctx.actions.apply(copyStack(ctx.doc.value, item.id, stackItems(item, ctx).map((x) => x.id)));
    },
  },
  {
    id: 'clear-modifiers',
    title: 'Remove modifiers',
    section: 'edit',
    order: 52,
    when: (item, ctx) => stackItems(item, ctx).some((x) => ctx.doc.value.stacks[x.id]?.length),
    run: (item, ctx) => {
      const gone = new Set(stackItems(item, ctx).map((x) => x.id));
      ctx.actions.set(['stacks'], Object.fromEntries(Object.entries(ctx.doc.value.stacks).filter(([id]) => !gone.has(id))));
    },
  },
  {
    id: 'export-csv',
    title: 'Export CSV',
    section: 'data',
    when: (item, ctx) => itemTables(item, ctx).length > 0,
    run: (item, ctx) => {
      for (const t of itemTables(item, ctx)) download(`${t.name}.csv`, tableToCsv(t.table()));
    },
  },
  {
    id: 'remove',
    title: 'Remove',
    section: 'remove',
    when: (item, ctx) => item.type === 'script' || isPut(item, ctx) || (item.type === 'layer' && item.id in ctx.doc.value.fetched),
    run: (item, ctx) => {
      if (item.type === 'script') return ctx.actions.apply(deleteScript(ctx.doc.value, item.id));
      if (item.type === 'layer' && item.id in ctx.doc.value.fetched) return ctx.actions.removeFetched(item.id);
      const layer = ctx.status.value?.layers.find((l) => l.id === item.id);
      ctx.engine()?.removePut(item.type === 'set' ? item.id : (layer?.group?.id ?? item.id));
    },
  },
];

export const SQL_ITEM_MENU: ItemMenuEntry[] = [
  {
    id: 'query-sql',
    title: 'Query in SQL',
    section: 'data',
    order: 10,
    when: (item, ctx) => itemTables(item, ctx).length > 0,
    run: (item, ctx) => {
      const [t] = itemTables(item, ctx);
      requestEditor(ctx, 'sql', `SELECT *\nFROM ${sqlIdentifier(t.name)}\nLIMIT 100;\n`, 'replace');
    },
  },
];

export const PYTHON_ITEM_MENU: ItemMenuEntry[] = [
  {
    id: 'open-python',
    title: 'Open in Python',
    section: 'data',
    order: 20,
    when: (item, ctx) => dataId(item, ctx) !== null,
    run: (item, ctx) => {
      const id = dataId(item, ctx)!;
      const name = id.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^(?=\d)/, '_') || 'item';
      requestEditor(ctx, 'python', `${name} = data(${JSON.stringify(id)})`, 'append');
    },
  },
];
