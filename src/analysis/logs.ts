/**
 * Lays out drilled holes for the log view: which holes, in what order, and where each one's
 * depths go on the shared vertical axis. Charting is left to the view; this is plain data.
 */
import { holeOffsetAt, type Hole, type HoleSet } from '@data-exp-lab/formats';
import type { LogSettings } from '../model/document';

export interface LogHole {
  id: string;
  hole: Hole;
  set: HoleSet;
}

export interface LogColumn extends LogHole {
  /**
   * Vertical position of measured depth d is `offset - down(d)` (elevation datum), where down is how
   * far below the collar the hole is there, or `d - offset` (depth, flatten).
   */
  offset: number;
}

export interface LogLayout {
  columns: LogColumn[];
  /** Elevation increases up the axis; depths increase down it. */
  axis: 'elevation' | 'depth';
  title: string;
  /** Holes left out, and why: no collar elevation, or no top to flatten on. */
  omitted: { id: string; reason: string }[];
}

/** `property=category`, split at the first `=`. */
export function parseTopKey(key: string): { property: string; category: string } | null {
  const k = key.indexOf('=');
  return k > 0 ? { property: key.slice(0, k), category: key.slice(k + 1) } : null;
}

/** Depth of the shallowest interval or sample of `category` in `property`; null when the hole has none. */
export function topDepth(hole: Hole, property: string, category: string): number | null {
  const v = hole.values[property];
  const k = v?.categories?.indexOf(category) ?? -1;
  return k >= 0 ? v!.from[k] : null;
}

/** The collar elevation the elevation datum uses: the DEM's when asked and known, else the tables'. */
export function collarElevation(hole: Hole, settings: Pick<LogSettings, 'collar'>, ground?: ReadonlyMap<Hole, number>): number | null {
  if (settings.collar === 'dem') {
    const z = ground?.get(hole);
    if (z !== undefined && Number.isFinite(z)) return z;
  }
  return hole.elevation;
}

/** The value a hole sorts by; undefined sorts last. */
export function sortValue(hole: Hole, sortBy: string, ground?: ReadonlyMap<Hole, number>, collar: LogSettings['collar'] = 'file'): string | number | undefined {
  if (sortBy === 'name') return hole.id;
  if (sortBy === 'elevation') return collarElevation(hole, { collar }, ground) ?? undefined;
  if (sortBy === 'depth') return hole.depth;
  if (sortBy === 'lon') return hole.lon;
  if (sortBy === 'lat') return hole.lat;
  if (sortBy.startsWith('meta:')) return hole.meta[sortBy.slice(5)];
  if (sortBy.startsWith('top:')) {
    const t = parseTopKey(sortBy.slice(4));
    return (t && topDepth(hole, t.property, t.category)) ?? undefined;
  }
  return undefined;
}

export function layoutLogs(holes: readonly LogHole[], settings: LogSettings, ground?: ReadonlyMap<Hole, number>): LogLayout {
  const omitted: LogLayout['omitted'] = [];
  const columns: LogColumn[] = [];
  const flatten = settings.datum === 'flatten' && settings.flattenOn ? parseTopKey(settings.flattenOn) : null;
  for (const h of holes) {
    if (settings.datum === 'elevation') {
      const z = collarElevation(h.hole, settings, ground);
      if (z === null) omitted.push({ id: h.id, reason: 'no collar elevation' });
      else columns.push({ ...h, offset: z });
    } else if (flatten) {
      const top = topDepth(h.hole, flatten.property, flatten.category);
      if (top === null) omitted.push({ id: h.id, reason: `no ${flatten.category}` });
      else columns.push({ ...h, offset: top });
    } else {
      columns.push({ ...h, offset: 0 });
    }
  }
  if (settings.sortBy) {
    const keyed = columns.map((c, k) => ({ c, k, v: sortValue(c.hole, settings.sortBy!, ground, settings.collar) }));
    const sign = settings.descending ? -1 : 1;
    keyed.sort((a, b) => {
      if (a.v === undefined || b.v === undefined) return a.v === b.v ? a.k - b.k : a.v === undefined ? 1 : -1;
      const d = typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : String(a.v).localeCompare(String(b.v), undefined, { numeric: true });
      return d * sign || a.k - b.k;
    });
    columns.splice(0, columns.length, ...keyed.map((x) => x.c));
  }
  const title =
    settings.datum === 'elevation' ? `Elevation, ft (collar from ${settings.collar === 'dem' ? 'the DEM' : 'the tables'})` : flatten ? `Depth below ${flatten.category}, ft` : 'Depth below collar, ft';
  return { columns, axis: settings.datum === 'elevation' ? 'elevation' : 'depth', title, omitted };
}

export interface IntervalRow {
  hole: string;
  top: number;
  base: number;
  value: string | number;
}
export interface SampleRow {
  hole: string;
  y: number;
  value: number;
}

/** Rows for charting: `fill` as intervals, `curve` as samples, both on the layout's vertical axis. */
export function logRows(layout: LogLayout, fill: string | null, curve: string | null): { intervals: IntervalRow[]; samples: SampleRow[] } {
  const place = (c: LogColumn, d: number): number => (layout.axis === 'elevation' ? c.offset - holeOffsetAt(c.hole, d)[2] : d - c.offset);
  const intervals: IntervalRow[] = [];
  const samples: SampleRow[] = [];
  for (const c of layout.columns) {
    const f = fill === null ? undefined : c.hole.values[fill];
    if (f) {
      for (let k = 0; k < f.from.length; k++) {
        const value = f.categories ? f.categories[k] : f.numbers![k];
        if (value === '' || (typeof value === 'number' && !Number.isFinite(value))) continue;
        intervals.push({ hole: c.id, top: place(c, f.from[k]), base: place(c, f.to[k]), value });
      }
    }
    const s = curve === null ? undefined : c.hole.values[curve];
    if (s?.numbers) {
      for (let k = 0; k < s.from.length; k++) {
        if (Number.isFinite(s.numbers[k])) samples.push({ hole: c.id, y: place(c, (s.from[k] + s.to[k]) / 2), value: s.numbers[k] });
      }
    }
  }
  return { intervals, samples };
}
