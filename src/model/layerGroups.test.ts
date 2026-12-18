import { describe, expect, it } from 'vitest';
import { defaultLayerSettings, documentFor, emptyDocument, upgradeDocument, validateDocument, type ViewerDocument } from './document';
import { DocumentStore } from './store';
import { groupLayers, groupOf, removeFromGroups, renameGroup, selectedGroups, ungroup } from './layerGroups';

function doc(): ViewerDocument {
  const d = emptyDocument();
  for (const id of ['a', 'b', 'c', 'd']) d.layers[id] = defaultLayerSettings('surface');
  return d;
}

describe('layer groups', () => {
  it('groups layers, moving them out of other groups, and names groups in turn', () => {
    const store = new DocumentStore(doc());
    store.apply(groupLayers(store.doc, ['a', 'b']).changes, 'local');
    expect(store.doc.groups).toEqual([{ id: 'group_1', label: 'Group 1', layers: ['a', 'b'] }]);
    store.apply(groupLayers(store.doc, ['b', 'c', 'nope'], ' Wells ').changes, 'local');
    expect(store.doc.groups).toEqual([
      { id: 'group_1', label: 'Group 1', layers: ['a'] },
      { id: 'group_2', label: 'Wells', layers: ['b', 'c'] },
    ]);
    expect(groupOf(store.doc, 'c')?.label).toBe('Wells');
    // A group whose last layer moves out goes.
    store.apply(groupLayers(store.doc, ['a', 'd']).changes, 'local');
    expect(store.doc.groups.map((g) => [g.label, g.layers])).toEqual([
      ['Wells', ['b', 'c']],
      ['Group 3', ['a', 'd']],
    ]);
  });

  it('renames, ungroups, removes layers and reports groups wholly selected', () => {
    const store = new DocumentStore(doc());
    store.apply(groupLayers(store.doc, ['a', 'b']).changes, 'local');
    store.apply(renameGroup(store.doc, 'group_1', '  Tops  '), 'local');
    expect(store.doc.groups[0].label).toBe('Tops');
    expect(renameGroup(store.doc, 'group_1', '   ')).toEqual([]);
    store.apply([{ path: ['selectedLayers'], value: ['a', 'b', 'c'] }], 'local');
    expect(selectedGroups(store.doc).map((g) => g.id)).toEqual(['group_1']);
    store.apply(removeFromGroups(store.doc, ['a']), 'local');
    expect(store.doc.groups[0].layers).toEqual(['b']);
    store.apply(ungroup(store.doc, ['group_1']), 'local');
    expect(store.doc.groups).toEqual([]);
  });

  it('validates groups, upgrades documents without them, and drops members a viewer lacks', () => {
    const d = doc();
    expect(() => validateDocument({ ...d, groups: [{ id: 'g', label: 'G', layers: ['zz'] }] })).toThrow(/not a layer/);
    expect(() => validateDocument({ ...d, groups: [{ id: 'g', label: 'G', layers: ['a'] }, { id: 'h', label: 'H', layers: ['a'] }] })).toThrow(/already in a group/);
    expect(() => validateDocument({ ...d, groups: [{ id: 'g', label: 'G', layers: [] }] })).toThrow(/layer ids/);
    const { groups: _, ...old } = d;
    expect((upgradeDocument(old) as ViewerDocument).groups).toEqual([]);
    const saved = { ...d, groups: [{ id: 'g', label: 'G', layers: ['a', 'x'] }, { id: 'h', label: 'H', layers: ['y'] }] };
    const { doc: opened } = documentFor({ layers: [{ id: 'a', kind: 'surface' }], remote: [] }, saved as ViewerDocument);
    expect(opened.groups).toEqual([{ id: 'g', label: 'G', layers: ['a'] }]);
  });
});
