/** Charts drawn by Python scripts: Altair (drawn as Vega-Lite) and matplotlib (drawn as SVG). */
import { layerTables } from '../data/layerTables';
import type { ViewerContext } from '../plugins/types';
import type { ChartType } from './types';

/** A table to start a script on, and two of its number columns, from what is loaded. */
export function starterTable(ctx: ViewerContext): { name: string; x: string; y: string } | null {
  const engine = ctx.engine();
  if (!engine) return null;
  const tables = layerTables(engine.tableSource());
  // Points and plain tables chart more readily than a surface's grid.
  const ranked = [...tables].sort((a, b) => Number(a.name.startsWith('layer_')) - Number(b.name.startsWith('layer_')));
  for (const t of ranked) {
    const numbers = t.columns.filter((c) => c.type === 'number').map((c) => c.name);
    if (numbers.length >= 2) {
      const y = numbers.includes('z') ? 'z' : numbers[1];
      const x = numbers.find((n) => n !== y) ?? numbers[0];
      return { name: t.name, x, y };
    }
  }
  return null;
}

const py = (s: string): string => JSON.stringify(s);

const SCRIPT = { name: 'script', label: 'Script', kind: 'code', language: 'python' } as const;

export const ALTAIR_CHART: ChartType = {
  id: 'altair',
  title: 'Altair',
  description: 'A Python script that sets chart to an Altair chart; tables come from table(name) or data(id).',
  params: [{ ...SCRIPT, default: 'import altair as alt\n\nchart = alt.Chart().mark_point()' }],
  manual: true,
  start(ctx): Record<string, string> {
    const t = starterTable(ctx);
    if (!t) return {};
    return {
      script: [
        'import altair as alt',
        '',
        `df = table(${py(t.name)}).to_pandas()`,
        'chart = (',
        '    alt.Chart(df)',
        '    .mark_circle(size=12, opacity=0.6)',
        `    .encode(x=${py(t.x)}, y=${py(t.y)}, tooltip=list(df.columns[:6]))`,
        '    .properties(width="container", height=260)',
        '    .interactive()',
        ')',
      ].join('\n'),
    };
  },
  render: (p, env) => env.python(String(p.script ?? '')),
};

export const MATPLOTLIB_CHART: ChartType = {
  id: 'matplotlib',
  title: 'Matplotlib',
  description: 'A Python script that draws with matplotlib; the figure (chart, or pyplot’s current one) is shown.',
  params: [{ ...SCRIPT, default: 'import matplotlib.pyplot as plt\n\nfig, ax = plt.subplots()\nchart = fig' }],
  manual: true,
  start(ctx): Record<string, string> {
    const t = starterTable(ctx);
    if (!t) return {};
    return {
      script: [
        'import matplotlib.pyplot as plt',
        '',
        `t = table(${py(t.name)})`,
        'fig, ax = plt.subplots(figsize=(7, 3.2))',
        `ax.hist(t[${py(t.y)}], bins=40)`,
        `ax.set_xlabel(${py(t.y)})`,
        'ax.set_ylabel("count")',
        'chart = fig',
      ].join('\n'),
    };
  },
  render: (p, env) => env.python(String(p.script ?? '')),
};

export const PYTHON_CHARTS: readonly ChartType[] = [ALTAIR_CHART, MATPLOTLIB_CHART];
