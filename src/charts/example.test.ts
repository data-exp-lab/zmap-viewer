import { describe, expect, it } from 'vitest';
import { readDelimited } from '@data-exp-lab/tables';
import { emptyDocument, validateDocument } from '../model/document';
import type { ViewerContext } from '../plugins/types';
import { buildExample } from './example';

const SAMPLES = readDelimited('x,y,z,porosity\n0,0,-10,0.1\n1,0,-20,0.2\n2,0,-30,0.3\n3,0,-40,0.4\n');

function context(python: boolean, layers = [
  { id: 'pts', label: 'Samples', kind: 'points', data: 'ready', origin: 'dataset' },
  { id: 'top', label: 'Top', kind: 'surface', data: 'ready', origin: 'dataset' },
]) {
  const doc = emptyDocument();
  return {
    doc: { value: doc },
    status: { value: { layers, tables: [] } },
    chartTypes: () => (python ? [{ id: 'altair' }, { id: 'matplotlib' }] : []),
    engine: () => ({
      tableSource: () => ({ layers, dataTable: (id: string) => (id === 'pts' ? SAMPLES : null), layerData: () => null, transform: null, tables: [] }),
    }),
  } as unknown as ViewerContext;
}

describe('the example', () => {
  it('makes charts and a stack from what is loaded', () => {
    const ctx = context(true);
    const ex = buildExample(ctx);
    const doc = validateDocument({ ...ctx.doc.value, ...Object.fromEntries(ex.changes.map((c) => [c.path[0], c.value])) });
    expect(Object.values(doc.charts).map((c) => c.type)).toEqual(['altair', 'matplotlib', 'matplotlib']);
    expect(ex.first).toBe('chart_1');
    expect(String(doc.charts.chart_1.params.script)).toContain('table("pts")');
    expect(String(doc.charts.chart_1.params.script)).toContain('"porosity:Q"');
    expect(String(doc.charts.chart_3.params.script)).toContain('get("top")');
    expect(doc.stacks.pts.map((s) => [s.type, s.enabled])).toEqual([
      ['thin', true],
      ['filter', true],
      ['scale', false],
    ]);
    expect(doc.stacks.pts[1].params).toEqual({ column: 'z', op: '<', value: '-20' });
    expect(ex.made).toHaveLength(4);
  });

  it('makes only the stack without Python, and nothing without data', () => {
    const ex = buildExample(context(false));
    expect(ex.changes.map((c) => c.path[0])).toEqual(['stacks']);
    expect(ex.first).toBeNull();
    expect(buildExample(context(true, [])).changes).toEqual([]);
  });
});
