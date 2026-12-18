/** Charts in the document (`doc.charts`). Each function returns the changes to apply. */
import type { Change, ChartDef, StepParam, ViewerDocument } from './document';
import { MAX_CHARTS } from './document';
import { freeNumber } from './ids';

/** An id not taken yet: chart_1, chart_2… */
export function chartId(doc: ViewerDocument): string {
  return `chart_${freeNumber((n) => `chart_${n}`, (id) => id in doc.charts)}`;
}

export function newChart(doc: ViewerDocument, chart: ChartDef): { changes: Change[]; id: string } {
  if (Object.keys(doc.charts).length >= MAX_CHARTS) throw new Error(`There can be at most ${MAX_CHARTS} charts.`);
  const id = chartId(doc);
  return { changes: [{ path: ['charts', id], value: chart }], id };
}

export function setChartParam(doc: ViewerDocument, id: string, name: string, value: StepParam): Change[] {
  const c = doc.charts[id];
  return c ? [{ path: ['charts', id], value: { ...c, params: { ...c.params, [name]: value } } }] : [];
}

export function renameChart(doc: ViewerDocument, id: string, label: string): Change[] {
  const c = doc.charts[id];
  const l = label.trim().slice(0, 200);
  return c && l ? [{ path: ['charts', id], value: { ...c, label: l } }] : [];
}

export function deleteChart(doc: ViewerDocument, id: string): Change[] {
  if (!(id in doc.charts)) return [];
  const { [id]: _, ...rest } = doc.charts;
  return [{ path: ['charts'], value: rest }];
}
