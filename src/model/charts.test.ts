import { describe, expect, it } from 'vitest';
import { emptyDocument, validateDocument, type Change, type ViewerDocument } from './document';
import { DocumentStore } from './store';
import { deleteChart, newChart, renameChart, setChartParam } from './charts';

const at = (doc: ViewerDocument, changes: Change[]): ViewerDocument => {
  const store = new DocumentStore(doc);
  store.apply(changes, 'test');
  return store.doc;
};

describe('charts in the document', () => {
  it('are made, changed, renamed and deleted', () => {
    let doc = emptyDocument();
    const a = newChart(doc, { label: 'Altair 1', type: 'altair', params: { script: 'chart = None' } });
    doc = at(doc, a.changes);
    const b = newChart(doc, { label: 'Logs', type: 'logs', params: {} });
    doc = at(doc, b.changes);
    expect([a.id, b.id]).toEqual(['chart_1', 'chart_2']);
    doc = at(doc, setChartParam(doc, 'chart_1', 'script', 'x = 1'));
    doc = at(doc, renameChart(doc, 'chart_1', '  Depths  '));
    expect(doc.charts.chart_1).toEqual({ label: 'Depths', type: 'altair', params: { script: 'x = 1' } });
    expect(renameChart(doc, 'chart_1', '  ')).toEqual([]);
    expect(setChartParam(doc, 'nope', 'x', 1)).toEqual([]);
    doc = at(doc, deleteChart(doc, 'chart_1'));
    expect(Object.keys(doc.charts)).toEqual(['chart_2']);
    expect(newChart(doc, { label: 'x', type: 'altair', params: {} }).id).toBe('chart_1');
  });

  it('are checked when a document is read, and documents without them have none', () => {
    const bad = { ...emptyDocument(), charts: { c: { label: 'C', type: 'Altair!', params: {} } } };
    expect(() => validateDocument(bad)).toThrow(/charts\.c\.type/);
    const noKey = { ...emptyDocument(), charts: { c: { label: 'C', type: 'altair', params: {}, extra: 1 } } };
    expect(() => validateDocument(noKey)).toThrow(/charts\.c/);
  });
});
