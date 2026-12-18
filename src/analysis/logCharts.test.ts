import { describe, expect, it } from 'vitest';
import { parse, View } from 'vega';
import { compile, type TopLevelSpec } from 'vega-lite';
import { propertySummary, readHoleTables, type HoleStatus } from '@data-exp-lab/formats';
import { DEFAULT_LOGS } from '../model/document';
import { categoryColors } from '@data-exp-lab/layers';
import { holesInBrush, logsSpec, MAX_LOGS, overviewRows, overviewSpec } from './logCharts';
import { layoutLogs, type LogHole } from './logs';

const set = readHoleTables([
  { name: 'c.csv', text: 'hole,lat,lon,elev,year\nA,39.1,-88.4,600,2001\nB,39.2,-88.3,640,1990\nC,39.3,-88.2,610,2010\n' },
  { name: 'u.csv', text: 'hole,from,to,unit\nA,0,50,Drift\nA,50,90,Shale\nB,0,80,Drift\nB,80,300,Sand\nC,0,30,Drift\n' },
  { name: 'g.csv', text: 'hole,depth,gr\nA,10,40\nA,60,110\nB,5,70\nB,100,30\n' },
]);
const holes: LogHole[] = set.holes.map((hole) => ({ id: `s:${hole.id}`, hole, set }));
const status: HoleStatus = {
  set: 's',
  properties: set.properties,
  meta: set.meta,
  summaries: Object.fromEntries(set.properties.map((p) => [p.name, propertySummary(set, p.name)])),
};

/** Compiles a Vega-Lite spec and runs it headless, as the view would, without drawing. */
async function run(spec: object): Promise<View> {
  const view = new View(parse(compile(spec as TopLevelSpec).spec), { renderer: 'none' });
  await view.runAsync();
  return view;
}

describe('overview', () => {
  it('shades holes by a numeric sort key and marks the selected ones', async () => {
    const rows = overviewRows(holes, new Set(['s:B']), 'meta:year');
    expect(rows.map((r) => [r.id, r.selected, r.key])).toEqual([
      ['s:A', false, 2001],
      ['s:B', true, 1990],
      ['s:C', false, 2010],
    ]);
    const view = await run(overviewSpec(rows, 'year', 'Viridis (matplotlib)', { width: 200, height: 150 }));
    expect(view.data('holes')).toHaveLength(3);
  });

  it('finds the holes inside a brush, whichever way it was drawn', () => {
    const rows = overviewRows(holes, new Set(), null);
    expect(holesInBrush(rows, { lon: [-88.25, -88.45], lat: [39.0, 39.25] })).toEqual(['s:A', 's:B']);
    expect(holesInBrush(rows, null)).toEqual([]);
  });
});

describe('logs', () => {
  it('draws a column per hole in the layout order, with the 3D view category colors', async () => {
    const layout = layoutLogs(holes, { ...DEFAULT_LOGS, sortBy: 'meta:year' });
    const spec = logsSpec({ layout, fill: 'unit', curve: 'gr', status, colormap: 'Grayscale', height: 300, columnWidth: 60 });
    expect(spec.facet.column.sort).toEqual(['s:B', 's:A', 's:C']);
    const color = (spec.spec.layer[0] as { encoding: { color: { scale: { domain: string[]; range: string[] } } } }).encoding.color.scale;
    expect(color.domain).toEqual(['Drift', 'Sand', 'Shale']);
    expect(color.range).toEqual([...categoryColors(['Drift', 'Sand', 'Shale']).values()]);
    const view = await run(spec);
    const rows = view.data('logs') as { track: string }[];
    expect(rows.filter((r) => r.track === 'fill')).toHaveLength(5);
    expect(rows.filter((r) => r.track === 'curve')).toHaveLength(4);
  });

  it('caps the columns drawn', () => {
    const many: LogHole[] = Array.from({ length: MAX_LOGS + 5 }, (_, k) => ({ ...holes[0], id: `s:${k}` }));
    const spec = logsSpec({ layout: layoutLogs(many, DEFAULT_LOGS), fill: 'unit', curve: null, status, colormap: 'Grayscale', height: 100, columnWidth: 30 });
    expect(spec.facet.column.sort).toHaveLength(MAX_LOGS);
    expect(spec.spec.layer).toHaveLength(1);
  });

  it("draws text and rules in the theme's colours", () => {
    const colors = { text: '#1f1f24', muted: '#5f5f68', rule: 'rgba(0, 0, 0, 0.18)' };
    const logs = logsSpec({ layout: layoutLogs(holes, DEFAULT_LOGS), fill: 'unit', curve: 'gr', status, colormap: 'Grayscale', height: 100, columnWidth: 30, colors });
    expect(logs.config.axis).toMatchObject({ labelColor: colors.text, titleColor: colors.text, gridColor: colors.rule, tickColor: colors.muted });
    expect(logs.config.header.labelColor).toBe(colors.text);
    expect(logs.title.color).toBe(colors.text);
    expect(JSON.stringify(logs)).not.toMatch(/#fff\b|#ddd/);
    const overview = overviewSpec(overviewRows([], new Set(), null), 'year', 'Viridis (matplotlib)', { width: 100, height: 100 }, colors);
    expect(overview.config.legend.labelColor).toBe(colors.text);
    expect(JSON.stringify(overview)).not.toMatch(/#fff\b|#ddd/);
  });
});
