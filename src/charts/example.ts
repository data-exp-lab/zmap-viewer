/**
 * "Load example": charts and a modifier stack that show off what the viewer does, made from
 * whatever is loaded (a points layer, the surfaces), so it works on any dataset.
 */
import { cellValue } from '@data-exp-lab/tables';
import { layerTables } from '../data/layerTables';
import type { Change, ChartDef, ViewerDocument } from '../model/document';
import { chartId } from '../model/charts';
import type { ViewerContext } from '../plugins/types';

export interface Example {
  changes: Change[];
  /** The first chart made, to show; null when no chart could be made. */
  first: string | null;
  /** What was made, in words. */
  made: string[];
}

const py = (s: string): string => JSON.stringify(s);

/** The scripts of the example charts, by what is loaded. */
export function brushingScript(table: string, color: string): string {
  return [
    'import altair as alt',
    '',
    `df = table(${py(table)}).to_pandas()`,
    '',
    '# Drag a box on the map: the histogram shows only the points in it.',
    'brush = alt.selection_interval(encodings=["x", "y"])',
    'base = alt.Chart(df).properties(width=320, height=260)',
    'plan = base.mark_circle(size=14).encode(',
    '    x=alt.X("x:Q", scale=alt.Scale(zero=False), title="x, ft"),',
    '    y=alt.Y("y:Q", scale=alt.Scale(zero=False), title="y, ft"),',
    `    color=alt.condition(brush, alt.Color(${py(`${color}:Q`)}, scale=alt.Scale(scheme="viridis")), alt.value("lightgray")),`,
    `    tooltip=[${py('x')}, ${py('y')}, ${py('z')}${color !== 'z' ? `, ${py(color)}` : ''}],`,
    ').add_params(brush)',
    'hist = base.mark_bar().encode(',
    '    x=alt.X("z:Q", bin=alt.Bin(maxbins=30), title="elevation, ft"),',
    '    y=alt.Y("count()", title="points"),',
    ').transform_filter(brush)',
    'chart = (plan | hist).properties(title="Brush the map: the histogram follows")',
  ].join('\n');
}

export const CROSS_SECTION_SCRIPT = [
  'import matplotlib.pyplot as plt',
  'import numpy as np',
  '',
  '# A west-east section through the middle of every surface, in its own colour.',
  'fig, ax = plt.subplots(figsize=(9, 3.6))',
  'for id, label in surfaces():',
  '    s = get(id)',
  '    row = s.values[s.shape[0] // 2]',
  '    ax.plot(s.x, row, color=s.color, lw=1.5, label=label)',
  '    ax.fill_between(s.x, row, np.nanmin(row), color=s.color, alpha=0.15)',
  'ax.set_xlabel("x, ft")',
  'ax.set_ylabel("elevation, ft")',
  'ax.set_title("Section through the middle of the surfaces")',
  'ax.legend(fontsize=7, ncol=2, loc="lower left")',
  'chart = fig',
].join('\n');

export function contourScript(surface: string): string {
  return [
    'import matplotlib.pyplot as plt',
    '',
    `s = get(${py(surface)})`,
    'fig, ax = plt.subplots(figsize=(6.5, 4.5))',
    'filled = ax.contourf(s.x, s.y, s.values, levels=24, cmap="terrain")',
    'ax.contour(s.x, s.y, s.values, levels=12, colors="k", linewidths=0.4)',
    'fig.colorbar(filled, ax=ax, label="elevation, ft")',
    'ax.set_aspect("equal")',
    'ax.set_title(s.label)',
    'chart = fig',
  ].join('\n');
}

/** The example's changes to `doc`, from what `ctx` has loaded. */
export function buildExample(ctx: ViewerContext, doc: ViewerDocument = ctx.doc.value): Example {
  const layers = ctx.status.value?.layers ?? [];
  const engine = ctx.engine();
  const tables = engine ? layerTables(engine.tableSource()) : [];
  const python = ctx.chartTypes().some((t) => t.id === 'altair');
  const made: string[] = [];
  const charts: Record<string, ChartDef> = { ...doc.charts };
  const stacks = { ...doc.stacks };
  let first: string | null = null;
  const add = (chart: ChartDef): void => {
    const id = chartId({ ...doc, charts });
    charts[id] = chart;
    first ??= id;
    made.push(`the chart “${chart.label}”`);
  };

  const points = layers.find((l) => l.kind === 'points' && l.data === 'ready' && tables.some((t) => t.layer === l.id));
  const pointTable = points ? tables.find((t) => t.layer === points.id) : undefined;
  const surfaces = layers.filter((l) => l.kind === 'surface' && l.data === 'ready');

  if (python && pointTable) {
    const numbers = pointTable.columns.filter((c) => c.type === 'number').map((c) => c.name);
    const color = numbers.find((c) => !['x', 'y', 'z'].includes(c)) ?? 'z';
    add({ label: `Example: ${points!.label}, brushed`, type: 'altair', params: { script: brushingScript(pointTable.name, color) } });
  }
  if (python && surfaces.length) {
    add({ label: 'Example: section through the surfaces', type: 'matplotlib', params: { script: CROSS_SECTION_SCRIPT } });
    add({ label: `Example: ${surfaces[0].label}, contoured`, type: 'matplotlib', params: { script: contourScript(surfaces[0].id) } });
  }

  // A stack that thins the points and keeps the deeper half, on a layer that has none yet.
  if (points && pointTable && !stacks[points.id]?.length) {
    const z = pointTable.table().columns.find((c) => c.name === 'z');
    const values = z ? Array.from({ length: pointTable.rows }, (_, r) => cellValue(z, r)).filter((v): v is number => typeof v === 'number' && Number.isFinite(v)) : [];
    values.sort((a, b) => a - b);
    const median = values.length ? values[Math.floor(values.length / 2)] : null;
    stacks[points.id] = [
      { id: 'thin', type: 'thin', enabled: true, params: { every: 2 } },
      ...(median !== null ? [{ id: 'filter', type: 'filter', enabled: true, params: { column: 'z', op: '<', value: String(Math.round(median)) } }] : []),
      { id: 'scale', type: 'scale', enabled: false, params: { column: 'z', scale: 1, offset: 500 } },
    ];
    made.push(`a modifier stack on “${points.label}” (select it to see it)`);
  }

  const changes: Change[] = [];
  if (Object.keys(charts).length !== Object.keys(doc.charts).length) changes.push({ path: ['charts'], value: charts });
  if (stacks !== doc.stacks && Object.keys(stacks).length !== Object.keys(doc.stacks).length) changes.push({ path: ['stacks'], value: stacks });
  return { changes, first, made };
}
