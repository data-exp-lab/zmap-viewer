import { describe, expect, it } from 'vitest';
import { emptyDocument, type ViewerDocument } from '../model/document';
import { PluginRegistry } from './registry';
import { CORE_ITEM_MENU, itemLayers, PYTHON_ITEM_MENU, SQL_ITEM_MENU } from './itemMenu';
import type { ItemMenuEntry, TreeItem, ViewerContext } from './types';

function context(doc: ViewerDocument, layers: { id: string; kind: string; origin: string; group?: { id: string } }[]) {
  const changes: unknown[] = [];
  const ctx = {
    doc: { value: doc },
    status: { value: { layers, tables: [] } },
    engine: () => null,
    actions: {
      apply: (c: unknown[]) => changes.push(...c),
      set: (path: string[], value: unknown) => changes.push({ path, value }),
    },
  } as unknown as ViewerContext;
  return { ctx, changes };
}

const offered = (entries: ItemMenuEntry[], item: TreeItem, ctx: ViewerContext) =>
  entries.filter((e) => !e.when || e.when(item, ctx)).map((e) => (typeof e.title === 'string' ? e.title : e.title(item, ctx)));

describe('the layer tree menu', () => {
  const doc = emptyDocument();
  doc.layers = {
    a: { ...doc.layers.a, visible: true } as never,
    b: { visible: false } as never,
    'h:1': { visible: true } as never,
    'h:2': { visible: true } as never,
  };
  doc.selectedLayers = ['a', 'b'];
  doc.groups = [{ id: 'g', label: 'Mine', layers: ['a'] }];
  const layers = [
    { id: 'a', kind: 'surface', origin: 'dataset' },
    { id: 'b', kind: 'surface', origin: 'dataset' },
    { id: 'h:1', kind: 'hole', origin: 'put', group: { id: 'h' } },
    { id: 'h:2', kind: 'hole', origin: 'put', group: { id: 'h' } },
  ];

  it('acts on the whole selection from a selected layer, and on one layer otherwise', () => {
    const { ctx } = context(doc, layers);
    expect(itemLayers({ type: 'layer', id: 'a' }, ctx)).toEqual(['a', 'b']);
    expect(itemLayers({ type: 'layer', id: 'h:1' }, ctx)).toEqual(['h:1']);
    expect(itemLayers({ type: 'set', id: 'h' }, ctx)).toEqual(['h:1', 'h:2']);
    expect(itemLayers({ type: 'group', id: 'g' }, ctx)).toEqual(['a']);
  });

  it('offers what fits the item', () => {
    const { ctx } = context(doc, layers);
    // a and b are not all visible: Show shows both.
    expect(offered(CORE_ITEM_MENU, { type: 'layer', id: 'a' }, ctx)).toEqual(['Show', 'Zoom to', 'Group selection', 'Ungroup']);
    expect(offered(CORE_ITEM_MENU, { type: 'set', id: 'h' }, ctx)).toEqual(['Hide', 'Zoom to', 'Remove']);
    expect(offered(CORE_ITEM_MENU, { type: 'group', id: 'g' }, ctx)).toEqual(['Hide', 'Zoom to', 'Rename…', 'Ungroup']);
    expect(offered(PYTHON_ITEM_MENU, { type: 'script', id: 's' }, ctx)).toEqual([]);
    expect(offered(PYTHON_ITEM_MENU, { type: 'layer', id: 'h:1' }, ctx)).toEqual(['Open in Python']);
    // No engine, no tables: nothing to query.
    expect(offered(SQL_ITEM_MENU, { type: 'set', id: 'h' }, ctx)).toEqual([]);
  });

  it('shows or hides every layer the item stands for', async () => {
    const { ctx, changes } = context(doc, layers);
    await CORE_ITEM_MENU.find((e) => e.id === 'toggle-visible')!.run!({ type: 'layer', id: 'a' }, ctx);
    expect(changes).toEqual([
      { path: ['layers', 'a', 'visible'], value: true },
      { path: ['layers', 'b', 'visible'], value: true },
    ]);
  });

  it('come from plugins, in sections', () => {
    const plugins = [
      { id: 'x', title: 'X', itemMenu: [{ id: 'late', title: 'Late', section: 'remove' as const }, { id: 'early', title: 'Early', section: 'view' as const, order: 200 }] },
      { id: 'y', title: 'Y', itemMenu: [{ id: 'first', title: 'First', section: 'view' as const, order: 1 }] },
    ];
    const registry = new PluginRegistry(plugins as never);
    expect(registry.itemMenu().map((e) => e.id)).toEqual(['first', 'early', 'late']);
  });
});
