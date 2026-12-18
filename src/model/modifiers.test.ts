import { describe, expect, it } from 'vitest';
import { defaultLayerSettings, documentFor, emptyDocument, upgradeDocument, validateDocument, type Modifier, type ViewerDocument } from './document';
import { DocumentStore } from './store';
import { deleteModifier, duplicateModifier, modifierId, modifiersUsing, newModifier, queryToScript } from './modifiers';
import { deleteScript, newScript, renameScript, scriptsOf, setScriptText } from './scripts';
import { diffDocuments } from './diff';

const boreholes: Modifier = {
  label: 'Boreholes',
  op: 'sql',
  inputs: { collar: 'raw_collar' },
  query: 'SELECT * FROM collar',
  script: null,
  as: { kind: 'holes', schema: null, crs: 'EPSG:26916' },
  enabled: true,
};

function withChanges(doc: ViewerDocument, changes: { path: string[]; value: unknown }[]): ViewerDocument {
  const store = new DocumentStore(doc);
  store.apply(changes, 'ui');
  return store.doc;
}

describe('scripts', () => {
  it('get ids and names of their language, and can be edited, renamed and deleted', () => {
    let doc = emptyDocument();
    const a = newScript(doc, 'sql', 'SELECT 1');
    doc = withChanges(doc, a.changes);
    const b = newScript(doc, 'sql', 'SELECT 2', 'Second');
    doc = withChanges(doc, b.changes);
    const p = newScript(doc, 'python', 'print(1)');
    doc = withChanges(doc, p.changes);
    expect([a.id, b.id, p.id]).toEqual(['query_1', 'query_2', 'script_1']);
    expect(scriptsOf(doc, 'sql').map((s) => s.script.label)).toEqual(['Query 1', 'Second']);
    doc = withChanges(doc, [...setScriptText(doc, a.id, 'SELECT 3'), ...renameScript(doc, a.id, ' Totals ')]);
    expect(doc.scripts[a.id]).toEqual({ label: 'Totals', language: 'sql', text: 'SELECT 3' });
    expect(setScriptText(doc, a.id, 'SELECT 3')).toEqual([]);
    doc = withChanges(doc, deleteScript(doc, a.id));
    expect(Object.keys(doc.scripts)).toEqual([b.id, p.id]);
  });

  it('are checked when a document is read', () => {
    const doc = emptyDocument();
    doc.scripts = { q: { label: 'Q', language: 'sql', text: 'SELECT 1' } };
    expect(validateDocument(structuredClone(doc)).scripts.q.text).toBe('SELECT 1');
    expect(() => validateDocument({ ...structuredClone(doc), scripts: { q: { label: 'Q', language: 'r', text: '' } } })).toThrow(/language/);
    expect(() => validateDocument({ ...structuredClone(doc), scripts: { 'no spaces': { label: 'Q', language: 'sql', text: '' } } })).toThrow(/id/);
  });
});

describe('modifiers', () => {
  it('get ids from their names that no modifier or layer has', () => {
    const doc = emptyDocument();
    doc.layers['boreholes:A-1'] = defaultLayerSettings('hole');
    expect(modifierId(doc, 'Boreholes')).toBe('boreholes_2');
    expect(modifierId(doc, 'Wells & logs', ['wells_logs'])).toBe('wells_logs_2');
    expect(modifierId(doc, '???')).toBe('modifier');
  });

  it('move a query into a script that a duplicate shares', () => {
    let doc = emptyDocument();
    const made = newModifier(doc, boreholes);
    doc = withChanges(doc, made.changes);
    const moved = queryToScript(doc, made.id)!;
    doc = withChanges(doc, moved.changes);
    expect(doc.modifiers[made.id]).toMatchObject({ script: moved.script, query: '' });
    expect(doc.scripts[moved.script]).toEqual({ label: 'Boreholes', language: 'sql', text: 'SELECT * FROM collar' });
    expect(queryToScript(doc, made.id)).toBeNull();
    const copy = duplicateModifier(doc, made.id)!;
    doc = withChanges(doc, copy.changes);
    expect(modifiersUsing(doc, moved.script).sort()).toEqual([made.id, copy.id].sort());
    doc = withChanges(doc, deleteModifier(doc, copy.id));
    expect(Object.keys(doc.modifiers)).toEqual([made.id]);
  });

  it('are checked when a document is read, and older documents have none', () => {
    const doc = emptyDocument();
    doc.modifiers = { boreholes };
    expect(validateDocument(structuredClone(doc)).modifiers.boreholes.as.crs).toBe('EPSG:26916');
    const bad = (patch: Partial<Modifier>) => validateDocument({ ...structuredClone(doc), modifiers: { boreholes: { ...boreholes, ...patch } } });
    expect(() => bad({ inputs: { 'not a name': 't' } })).toThrow(/not a name/);
    expect(() => bad({ as: { kind: 'mesh', schema: null, crs: null } as unknown as Modifier['as'] })).toThrow(/kind/);
    expect(() => bad({ op: 'r' as 'sql' })).toThrow(/op/);
    expect(bad({ op: 'python' }).modifiers.boreholes.op).toBe('python');
    const { modifiers: _m, scripts: _s, ...old } = emptyDocument();
    const up = upgradeDocument(old) as ViewerDocument;
    expect([up.modifiers, up.scripts]).toEqual([{}, {}]);
  });

  it('keep their outputs’ settings, groups and selection when a view is opened, before they run', () => {
    const view = emptyDocument();
    view.modifiers = { boreholes };
    view.layers['boreholes:A-1'] = { ...defaultLayerSettings('hole'), width: 9 };
    view.layers['other:A-1'] = defaultLayerSettings('hole');
    view.groups = [{ id: 'g', label: 'G', layers: ['boreholes:A-1'] }];
    view.selectedLayers = ['boreholes:A-1'];
    const { doc, ignored } = documentFor({ layers: [], remote: [] }, view);
    expect(doc.layers['boreholes:A-1']).toMatchObject({ width: 9 });
    expect(doc.groups).toHaveLength(1);
    expect(doc.selectedLayers).toEqual(['boreholes:A-1']);
    expect(ignored).toEqual(['other:A-1']);
  });

  it('mark changed modifiers and scripts in diffs', () => {
    const a = emptyDocument();
    a.modifiers = { boreholes };
    const b = structuredClone(a);
    b.modifiers.boreholes.enabled = false;
    b.scripts = { q: { label: 'Q', language: 'sql', text: '' } };
    const d = diffDocuments(a, b);
    expect([d.modifiers, d.scripts]).toEqual([['boreholes'], true]);
  });
});
