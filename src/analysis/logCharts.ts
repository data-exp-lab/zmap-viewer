/**
 * Vega-Lite specs for the log view: an overview of holes (a map by default) to brush holes into
 * the selection, and the selected holes' logs side by side. Plain JSON: the view loads Vega only
 * when it opens, and tests compile these specs in Node.
 */
import type { HoleStatus } from '@data-exp-lab/formats';
import { categoryColors, type ColormapName, MISSING_COLOR } from '@data-exp-lab/layers';
import { logRows, sortValue, type LogHole, type LogLayout } from './logs';

/** Most logs drawn at once; past it the view says how many it left out. */
export const MAX_LOGS = 60;
export const OVERVIEW_BRUSH = 'brush';
/** The log clicked: `{ hole: [id] }`, or empty. */
export const LOG_PICK = 'pick';

/** Vega scheme names nearest the viewer's colormaps, so a number reads alike in both views. */
const SCHEMES: Record<ColormapName, string> = {
  'Viridis (matplotlib)': 'viridis',
  'Inferno (matplotlib)': 'inferno',
  'Plasma (matplotlib)': 'plasma',
  'Magma (matplotlib)': 'magma',
  gist_earth: 'earth',
  'Cool to Warm': 'blueorange',
  'Rainbow Desaturated': 'rainbow',
  Grayscale: 'greys',
};
export const vegaScheme = (name: ColormapName): string => SCHEMES[name] ?? 'viridis';

/** The theme's colours the charts draw with: text, secondary text, and rules (grids, axes, frames). */
export interface ChartColors {
  text: string;
  muted: string;
  rule: string;
}
/** The dark theme's, for when the page's cannot be read. */
export const DARK_CHART_COLORS: ChartColors = { text: '#ddd', muted: '#999', rule: 'rgba(255, 255, 255, 0.25)' };

/** Transparent, small type, in the theme's colours. */
export function chartConfig(c: ChartColors = DARK_CHART_COLORS) {
  return {
    background: null,
    view: { stroke: c.rule },
    font: 'system-ui, sans-serif',
    axis: { labelColor: c.text, titleColor: c.text, gridColor: c.rule, gridOpacity: 0.6, domainColor: c.muted, tickColor: c.muted, labelFontSize: 10, titleFontSize: 11 },
    legend: { labelColor: c.text, titleColor: c.text, labelFontSize: 10, titleFontSize: 11 },
    header: { labelColor: c.text, titleColor: c.text, labelFontSize: 10, labelAngle: -40, labelAlign: 'right' as const, labelAnchor: 'start' as const },
  } as const;
}

export interface OverviewRow {
  id: string;
  label: string;
  lon: number;
  lat: number;
  selected: boolean;
  /** The sort key, when it is a number: points are shaded by it. */
  key: number | null;
}

export function overviewRows(holes: readonly LogHole[], selected: ReadonlySet<string>, sortBy: string | null): OverviewRow[] {
  return holes.map(({ id, hole }) => {
    const v = sortBy ? sortValue(hole, sortBy) : undefined;
    return { id, label: hole.id, lon: hole.lon, lat: hole.lat, selected: selected.has(id), key: typeof v === 'number' ? v : null };
  });
}

/** The holes inside a brush, as Vega reports it: the brushed range of each field. */
export function holesInBrush(rows: readonly OverviewRow[], brush: Record<string, unknown> | null | undefined): string[] {
  const lon = brush?.lon as [number, number] | undefined;
  const lat = brush?.lat as [number, number] | undefined;
  if (!lon || !lat) return [];
  const [x0, x1] = [Math.min(...lon), Math.max(...lon)];
  const [y0, y1] = [Math.min(...lat), Math.max(...lat)];
  return rows.filter((r) => r.lon >= x0 && r.lon <= x1 && r.lat >= y0 && r.lat <= y1).map((r) => r.id);
}

/** Holes as points by longitude and latitude; brushing picks them. Selected holes stand out. */
export function overviewSpec(rows: OverviewRow[], keyTitle: string | null, colormap: ColormapName, size: { width: number; height: number }, colors: ChartColors = DARK_CHART_COLORS) {
  return {
    $schema: 'https://vega.github.io/schema/vega-lite/v6.json',
    config: chartConfig(colors),
    width: size.width,
    height: size.height,
    data: { name: 'holes', values: rows },
    params: [{ name: OVERVIEW_BRUSH, select: { type: 'interval', encodings: ['x', 'y'], clear: 'dblclick' } }],
    mark: { type: 'point', filled: true, tooltip: true },
    encoding: {
      x: { field: 'lon', type: 'quantitative', title: 'Longitude', scale: { zero: false } },
      y: { field: 'lat', type: 'quantitative', title: 'Latitude', scale: { zero: false } },
      color:
        keyTitle === null
          ? { value: '#9cf' }
          : { field: 'key', type: 'quantitative', title: keyTitle, scale: { scheme: vegaScheme(colormap) }, legend: { orient: 'right', gradientLength: Math.max(40, size.height - 30) } },
      size: { condition: { test: 'datum.selected', value: 70 }, value: 18 },
      stroke: { condition: { test: 'datum.selected', value: colors.text }, value: null },
      opacity: { condition: { test: 'datum.selected', value: 1 }, value: 0.55 },
      tooltip: [
        { field: 'label', title: 'Hole' },
        ...(keyTitle === null ? [] : [{ field: 'key', title: keyTitle, format: '.4~g' }]),
      ],
    },
  };
}

export interface LogChartInput {
  layout: LogLayout;
  /** Property names; null leaves the track out. */
  fill: string | null;
  curve: string | null;
  /** From the holes' set (the first set's, if the holes come from several). */
  status: HoleStatus | null;
  colormap: ColormapName;
  height: number;
  columnWidth: number;
  /** The theme's colours; the dark theme's when absent. */
  colors?: ChartColors;
}

/**
 * The logs of `layout.columns` (at most {@link MAX_LOGS}) side by side on one vertical axis: `fill`
 * colors each log's intervals (categories with the 3D view's colors), and `curve` is drawn over it.
 */
export function logsSpec({ layout, fill, curve, status, colormap, height, columnWidth, colors = DARK_CHART_COLORS }: LogChartInput) {
  const shown = { ...layout, columns: layout.columns.slice(0, MAX_LOGS) };
  const { intervals, samples } = logRows(shown, fill, curve);
  const labels = new Map(shown.columns.map((c) => [c.id, c.hole.id]));
  const values = [
    ...intervals.map((r) => ({ track: 'fill', label: labels.get(r.hole), ...r })),
    ...samples.map((r) => ({ track: 'curve', label: labels.get(r.hole), ...r })),
  ];
  const fillInfo = status?.properties.find((p) => p.name === fill);
  const categories = fillInfo?.type === 'category' ? categoryColors(status!.summaries[fill!]?.categories ?? []) : null;
  const fillColor = categories
    ? { field: 'value', type: 'nominal', title: fill, scale: { domain: [...categories.keys()], range: [...categories.values()], unknown: MISSING_COLOR } }
    : { field: 'value', type: 'quantitative', title: fill, scale: { scheme: vegaScheme(colormap) } };
  const y = {
    type: 'quantitative',
    title: layout.title,
    scale: { reverse: layout.axis === 'depth', zero: false, nice: true },
  };
  const layers: object[] = [];
  if (fill !== null) {
    layers.push({
      params: [{ name: LOG_PICK, select: { type: 'point', fields: ['hole'], on: 'click' } }],
      transform: [{ filter: "datum.track === 'fill'" }],
      mark: { type: 'rect', tooltip: true },
      encoding: {
        y: { field: 'top', ...y },
        y2: { field: 'base' },
        color: fillColor,
        tooltip: [
          { field: 'label', title: 'Hole' },
          { field: 'value', title: fill },
          { field: 'top', title: 'Top', format: '.1f' },
          { field: 'base', title: 'Base', format: '.1f' },
        ],
      },
    });
  }
  if (curve !== null) {
    layers.push({
      transform: [{ filter: "datum.track === 'curve'" }],
      mark: { type: 'line', color: colors.text, strokeWidth: 1, opacity: 0.9 },
      encoding: {
        y: { field: 'y', ...y },
        // The curve's name is the chart's title, not each column's.
        x: { field: 'value', type: 'quantitative', title: null, scale: { zero: false }, axis: { tickCount: 2, grid: false, labelFontSize: 8 } },
        order: { field: 'y' },
      },
    });
  }
  return {
    $schema: 'https://vega.github.io/schema/vega-lite/v6.json',
    config: chartConfig(colors),
    title: { text: [fill && `${fill} (fill)`, curve && `${curve} (curve)`].filter(Boolean).join(' · '), color: colors.text, fontSize: 11, anchor: 'start' as const },
    data: { name: 'logs', values },
    facet: {
      column: {
        field: 'hole',
        type: 'nominal',
        title: null,
        sort: shown.columns.map((c) => c.id),
        header: { labelExpr: `${JSON.stringify(Object.fromEntries(labels))}[datum.value]` },
      },
    },
    spacing: 6,
    resolve: { scale: { y: 'shared', x: 'shared', color: 'shared' } },
    spec: { width: columnWidth, height, layer: layers },
  };
}
