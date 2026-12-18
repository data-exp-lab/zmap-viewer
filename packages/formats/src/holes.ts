/**
 * Drilled holes from CSV tables: where each hole is, what is known about it, and what was measured
 * down it. The tables' layout is not fixed: columns are recognized by name (`detectColumns`), a
 * table without depths is a collar table joined to the others by hole id, and each remaining column
 * is a property (measured along the hole) or metadata (one value per hole). Depths are below the
 * collar, holes are vertical, and lengths are kept in feet, as the scene's elevations are.
 */
import { csvParseRows } from 'd3-dsv';

/** Most rows read from all tables of a set, and most holes: well past hundreds of holes. */
export const MAX_HOLE_ROWS = 5_000_000;
export const MAX_HOLES = 100_000;

export type LengthUnit = 'ft' | 'm';
const FEET: Record<LengthUnit, number> = { ft: 1, m: 1 / 0.3048 };

/** `x` and `y` are projected coordinates (eastings and northings), turned into lon/lat with `toLonLat`. */
export type ColumnRole = 'hole' | 'lat' | 'lon' | 'x' | 'y' | 'elevation' | 'depth' | 'from' | 'to' | 'thickness' | 'totalDepth';

/** How a property's values lie along a hole: at depths (a sensor log) or over intervals (layers). */
export type PropertyShape = 'samples' | 'intervals';
export type ValueType = 'number' | 'category';

export interface PropertyInfo {
  name: string;
  shape: PropertyShape;
  type: ValueType;
}

/** One property down one hole, sorted by depth. Samples have `to` equal to `from`. */
export interface HoleValues {
  from: Float64Array;
  to: Float64Array;
  /** For numbers: NaN where missing. */
  numbers?: Float64Array;
  /** For categories: '' where missing. */
  categories?: string[];
}

export interface Hole {
  id: string;
  lon: number;
  lat: number;
  /** The projected x and y the tables gave, when the hole was placed from those; kept so it can be placed again in another coordinate system. */
  xy?: [number, number];
  /** Ground level at the collar, feet; null when the tables do not say. */
  elevation: number | null;
  /** Deepest depth known: a total depth column, or the deepest value. Feet below the collar. */
  depth: number;
  /** One value per hole, from columns that do not vary down a hole. */
  meta: Record<string, string | number>;
  values: Record<string, HoleValues>;
}

export interface HoleSet {
  holes: Hole[];
  properties: PropertyInfo[];
  /** Metadata columns, for sorting and inspection. */
  meta: { name: string; type: ValueType }[];
  /** Rows or holes left out, and why. */
  warnings: string[];
}

export interface HoleTable {
  /** A file name, for messages and to tell properties of the same name apart. */
  name: string;
  text: string;
}

const ROLE_NAMES: Record<ColumnRole, string[]> = {
  hole: ['hole', 'holeid', 'holename', 'well', 'wellid', 'wellname', 'borehole', 'boreholeid', 'bore', 'site', 'siteid', 'uwi', 'api', 'id', 'name'],
  lat: ['lat', 'latitude'],
  lon: ['lon', 'long', 'lng', 'longitude'],
  x: ['x', 'easting', 'east', 'utmx', 'utmeasting', 'xcoord'],
  y: ['y', 'northing', 'north', 'utmy', 'utmnorthing', 'ycoord'],
  elevation: ['elev', 'elevation', 'collarelev', 'collarelevation', 'groundelevation', 'groundelev', 'groundlevel', 'gl', 'surfaceelevation', 'z'],
  depth: ['depth', 'md', 'measureddepth', 'sampledepth'],
  from: ['from', 'top', 'depthfrom', 'fromdepth', 'topdepth', 'start', 'depthtop'],
  to: ['to', 'base', 'bottom', 'depthto', 'todepth', 'basedepth', 'end', 'depthbottom', 'depthbase'],
  thickness: ['thickness', 'thick', 'length', 'intervallength'],
  totalDepth: ['td', 'totaldepth', 'maxdepth', 'holedepth', 'welldepth'],
};
const UNIT_SUFFIX = /(ft|feet|m|meters|metres)$/;

/** Lowercase letters and digits only, so "Depth (ft)", "depth_ft" and "DEPTH" compare alike. */
const normalize = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * The role of each column the names make clear; a column is listed under at most one role. A
 * schema's names are tried first, and its ignored columns get no role.
 */
export function detectColumns(header: readonly string[], schema?: HoleSchema): Partial<Record<ColumnRole, number>> {
  const roles: Partial<Record<ColumnRole, number>> = {};
  const ignored = new Set((schema?.ignore ?? []).map(normalize));
  const taken = new Set<number>();
  if (schema) {
    for (const role of Object.keys(schema.columns) as ColumnRole[]) {
      const names = schema.columns[role]!.map(normalize);
      const k = header.findIndex((h, i) => !taken.has(i) && names.includes(normalize(h)));
      if (k >= 0) {
        roles[role] = k;
        taken.add(k);
      }
    }
  }
  const roleOf = (name: string): ColumnRole | undefined => {
    const n = normalize(name);
    const bare = n.replace(UNIT_SUFFIX, '');
    for (const role of Object.keys(ROLE_NAMES) as ColumnRole[]) {
      if (ROLE_NAMES[role].includes(n) || (bare !== n && bare !== '' && ROLE_NAMES[role].includes(bare))) return role;
    }
    return undefined;
  };
  header.forEach((name, k) => {
    if (taken.has(k) || ignored.has(normalize(name))) return;
    const role = roleOf(name);
    if (role && roles[role] === undefined) roles[role] = k;
  });
  return roles;
}

/**
 * How a family of hole tables is laid out, for tables whose column names the generic detection
 * would miss or misread: which columns hold the hole id, position, depths and elevation, which
 * repeat others (in another unit) and are left out, and the depth unit and CRS. Presets are in
 * holeSchemas.ts; plugins contribute more.
 */
export interface HoleSchema {
  id: string;
  title: string;
  description?: string;
  /** Column names per role, matched with case and punctuation ignored, tried in order. */
  columns: Partial<Record<ColumnRole, readonly string[]>>;
  /** Columns that are neither properties nor metadata, e.g. the same depths in metres. */
  ignore?: readonly string[];
  /** Unit of depths and elevations. */
  unit?: LengthUnit;
  /** The CRS of `x` and `y`: an EPSG code or a proj4 or WKT definition. */
  crs?: string;
  /** Interval properties listed first, so the first one shown is the most useful. */
  preferred?: readonly string[];
  /**
   * How tables of this family are recognised: each entry is a set of column names a table has. A
   * set of tables matches when every table has every name of at least one entry.
   */
  recognize: readonly (readonly string[])[];
}

/** Whether every table (given by its header) has one of the schema's column signatures. */
export function schemaMatches(schema: HoleSchema, headers: readonly (readonly string[])[]): boolean {
  if (headers.length === 0) return false;
  const signatures = schema.recognize.map((s) => s.map(normalize));
  return headers.every((h) => {
    const names = new Set(h.map(normalize));
    return signatures.some((sig) => sig.every((n) => names.has(n)));
  });
}

/** The first schema whose signatures every table has; null when none does. */
export function findHoleSchema(schemas: readonly HoleSchema[], headers: readonly (readonly string[])[]): HoleSchema | null {
  return schemas.find((s) => schemaMatches(s, headers)) ?? null;
}

/** The header row of a CSV table, for recognising its schema without reading it all. */
export function csvHeader(text: string): string[] {
  const line = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? '';
  return (csvParseRows(line)[0] ?? []).map((h) => h.trim());
}

/** Turns projected x, y (in place) into lon, lat. */
export type ToLonLat = (x: Float64Array, y: Float64Array) => void;

export interface ReadHoleOptions {
  /** Unit of depths and elevations; the schema's, else feet. */
  unit?: LengthUnit;
  schema?: HoleSchema;
  /** For tables with `x` and `y` columns: their CRS to lon/lat. */
  toLonLat?: ToLonLat;
}

const MISSING = new Set(['', 'na', 'nan', 'null', 'none', '-999.25']);
const isMissing = (v: string | undefined): boolean => v === undefined || MISSING.has(v.trim().toLowerCase());
const toNumber = (v: string | undefined): number => (isMissing(v) ? NaN : Number(v!.trim()));

interface ParsedTable {
  name: string;
  header: string[];
  rows: string[][];
  roles: Partial<Record<ColumnRole, number>>;
}

/**
 * Reads holes from tables: a collar table (no depth columns) and any number of data tables, or
 * data tables that carry the collar on every row. Depths and elevations are in `unit`.
 */
export function readHoleTables(tables: readonly HoleTable[], opts: ReadHoleOptions = {}): HoleSet {
  const toFeet = FEET[opts.unit ?? opts.schema?.unit ?? 'ft'];
  const { schema } = opts;
  /** Projected positions per hole, turned into lon/lat at the end in one batch. */
  const projected = new Map<Hole, [number, number]>();
  const warnings: string[] = [];
  let rowCount = 0;
  const parsed: ParsedTable[] = tables.map((t) => {
    const all = csvParseRows(t.text.replace(/^\uFEFF/, ''));
    const header = (all.shift() ?? []).map((h) => h.trim());
    const rows = all.filter((r) => r.some((c) => c.trim() !== ''));
    rowCount += rows.length;
    if (rowCount > MAX_HOLE_ROWS) throw new Error(`more than ${MAX_HOLE_ROWS} rows in the hole tables`);
    return { name: t.name, header, rows, roles: detectColumns(header, schema) };
  });

  const holes = new Map<string, Hole>();
  /** Collar columns seen per hole, to warn when tables disagree. */
  const holeOf = (table: ParsedTable, row: string[]): Hole | null => {
    const { roles } = table;
    const lat = toNumber(row[roles.lat ?? -1]);
    const lon = toNumber(row[roles.lon ?? -1]);
    // Without a hole column, a hole is a location.
    const id = roles.hole !== undefined ? row[roles.hole]?.trim() : Number.isFinite(lat) && Number.isFinite(lon) ? `${lat},${lon}` : '';
    if (!id) return null;
    let hole = holes.get(id);
    if (!hole) {
      if (holes.size >= MAX_HOLES) throw new Error(`more than ${MAX_HOLES} holes`);
      hole = { id, lon: NaN, lat: NaN, elevation: null, depth: 0, meta: {}, values: {} };
      holes.set(id, hole);
    }
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      hole.lat = lat;
      hole.lon = lon;
    } else {
      const x = toNumber(row[roles.x ?? -1]);
      const y = toNumber(row[roles.y ?? -1]);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        projected.set(hole, [x, y]);
        hole.xy = [x, y];
      }
    }
    const elevation = toNumber(row[roles.elevation ?? -1]) * toFeet;
    if (Number.isFinite(elevation)) hole.elevation = elevation;
    const td = toNumber(row[roles.totalDepth ?? -1]) * toFeet;
    if (Number.isFinite(td)) hole.depth = Math.max(hole.depth, td);
    return hole;
  };

  const properties: PropertyInfo[] = [];
  const metaColumns = new Map<string, ValueType>();
  const usedNames = new Set<string>();

  for (const table of parsed) {
    const { roles, header, rows } = table;
    if (roles.hole === undefined && (roles.lat === undefined || roles.lon === undefined)) {
      warnings.push(`${table.name}: no hole id or latitude and longitude columns; left out`);
      continue;
    }
    const shape: PropertyShape | null =
      roles.depth !== undefined ? 'samples' : roles.thickness !== undefined || (roles.from !== undefined && roles.to !== undefined) ? 'intervals' : null;
    const roleColumns = new Set(Object.values(roles));
    const ignored = new Set((schema?.ignore ?? []).map(normalize));
    const others = header.map((_, k) => k).filter((k) => !roleColumns.has(k) && header[k] !== '' && !ignored.has(normalize(header[k])));

    // Rows by hole, in the table's order.
    const byHole = new Map<Hole, string[][]>();
    let skipped = 0;
    for (const row of rows) {
      const hole = holeOf(table, row);
      if (!hole) {
        skipped++;
        continue;
      }
      let list = byHole.get(hole);
      if (!list) byHole.set(hole, (list = []));
      list.push(row);
    }
    if (skipped) warnings.push(`${table.name}: ${skipped} rows without a hole id or location`);

    for (const k of others) {
      const name = header[k];
      const numeric = rows.every((r) => isMissing(r[k]) || Number.isFinite(Number(r[k].trim())));
      const type: ValueType = numeric && rows.some((r) => !isMissing(r[k])) ? 'number' : 'category';
      // A column with one value per hole describes the hole; one that varies was measured down it.
      const perHole = [...byHole.values()].every((list) => {
        const first = list.find((r) => !isMissing(r[k]))?.[k]?.trim();
        return list.every((r) => isMissing(r[k]) || r[k].trim() === first);
      });
      if (shape === null || perHole) {
        if (!metaColumns.has(name)) metaColumns.set(name, type);
        for (const [hole, list] of byHole) {
          const v = list.find((r) => !isMissing(r[k]))?.[k]?.trim();
          if (v !== undefined) hole.meta[name] = type === 'number' ? Number(v) : v;
        }
        continue;
      }
      const propName = usedNames.has(name) ? `${table.name}: ${name}` : name;
      usedNames.add(propName);
      properties.push({ name: propName, shape, type });
      for (const [hole, list] of byHole) {
        const values = holeValues(list, roles, k, shape, type, toFeet);
        if (!values) continue;
        hole.values[propName] = values;
        const last = values.to.length ? values.to[values.to.length - 1] : 0;
        hole.depth = Math.max(hole.depth, last);
      }
    }
    // A data table with no property columns still says how deep its holes go.
    if (shape !== null) {
      for (const [hole, list] of byHole) {
        for (const r of list) {
          const d = Math.max(toNumber(r[roles.depth ?? -1]), toNumber(r[roles.to ?? -1])) * toFeet;
          if (Number.isFinite(d)) hole.depth = Math.max(hole.depth, d);
        }
      }
    }
  }

  if (projected.size) {
    const pending = [...projected].filter(([h]) => !Number.isFinite(h.lat) || !Number.isFinite(h.lon));
    if (pending.length && !opts.toLonLat) warnings.push(`${pending.length} holes have x and y but no coordinate system to place them with`);
    else if (pending.length) {
      const xs = Float64Array.from(pending, ([, p]) => p[0]);
      const ys = Float64Array.from(pending, ([, p]) => p[1]);
      opts.toLonLat!(xs, ys);
      pending.forEach(([h], k) => {
        h.lon = xs[k];
        h.lat = ys[k];
      });
    }
  }
  if (schema?.preferred?.length) {
    const rank = (p: PropertyInfo) => {
      const k = schema.preferred!.findIndex((n) => normalize(n) === normalize(p.name));
      return k < 0 ? Infinity : k;
    };
    // Stable: properties not named keep their order after the preferred ones.
    properties.sort((a, b) => rank(a) - rank(b));
  }

  // A hole with x and y is kept even when it could not be placed: it can be given a coordinate system later.
  const located = [...holes.values()].filter((h) => {
    const ok = h.xy !== undefined || (Number.isFinite(h.lat) && Number.isFinite(h.lon) && Math.abs(h.lat) <= 90 && Math.abs(h.lon) <= 180);
    if (!ok) warnings.push(`hole ${h.id}: no valid latitude and longitude; left out`);
    return ok;
  });
  return { holes: located, properties, meta: [...metaColumns].map(([name, type]) => ({ name, type })), warnings };
}

/** One property of one hole from its rows: samples sorted by depth, or intervals (thicknesses added up from the top). */
function holeValues(
  rows: string[][],
  roles: Partial<Record<ColumnRole, number>>,
  column: number,
  shape: PropertyShape,
  type: ValueType,
  toFeet: number,
): HoleValues | null {
  const entries: { from: number; to: number; raw: string }[] = [];
  let top = 0;
  for (const r of rows) {
    let from: number;
    let to: number;
    if (shape === 'samples') {
      from = to = toNumber(r[roles.depth!]) * toFeet;
    } else if (roles.from !== undefined && roles.to !== undefined) {
      from = toNumber(r[roles.from]) * toFeet;
      to = toNumber(r[roles.to]) * toFeet;
    } else {
      const thickness = toNumber(r[roles.thickness!]) * toFeet;
      const start = roles.from !== undefined ? toNumber(r[roles.from]) * toFeet : top;
      from = Number.isFinite(start) ? start : top;
      to = from + thickness;
      if (Number.isFinite(to)) top = to;
    }
    if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) continue;
    entries.push({ from, to, raw: r[column]?.trim() ?? '' });
  }
  if (entries.length === 0) return null;
  entries.sort((a, b) => a.from - b.from || a.to - b.to);
  const out: HoleValues = { from: Float64Array.from(entries, (e) => e.from), to: Float64Array.from(entries, (e) => e.to) };
  if (type === 'number') out.numbers = Float64Array.from(entries, (e) => toNumber(e.raw));
  else out.categories = entries.map((e) => (isMissing(e.raw) ? '' : e.raw));
  return out;
}

/** What the viewer shows of a hole set: its properties and what each spans. One object per set. */
export interface HoleStatus {
  /** The set's id: its group in the layer list. */
  set: string;
  properties: PropertyInfo[];
  meta: HoleSet['meta'];
  summaries: Record<string, PropertySummary>;
  /** The coordinate system the set's x and y were read in (from its layout or schema); null when none was given. */
  crs?: string | null;
  /** Whether any hole was placed from projected x and y, and so can be placed in another coordinate system. */
  projected?: boolean;
}

/** What a property spans over every hole of a set: the range of its numbers, or its categories in sorted order. */
export interface PropertySummary {
  range: [number, number] | null;
  categories: string[];
}

const summaries = new WeakMap<HoleSet, Map<string, PropertySummary>>();

/** Shared by every hole of the set, so holes shown together share one color scale. Computed once per set. */
export function propertySummary(set: HoleSet, property: string): PropertySummary {
  let bySet = summaries.get(set);
  if (!bySet) summaries.set(set, (bySet = new Map()));
  let summary = bySet.get(property);
  if (summary) return summary;
  let lo = Infinity;
  let hi = -Infinity;
  const categories = new Set<string>();
  for (const hole of set.holes) {
    const v = hole.values[property];
    for (const x of v?.numbers ?? []) {
      if (x < lo) lo = x;
      if (x > hi) hi = x;
    }
    for (const c of v?.categories ?? []) if (c !== '') categories.add(c);
  }
  summary = {
    range: lo <= hi ? [lo, hi] : null,
    categories: [...categories].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
  };
  bySet.set(property, summary);
  return summary;
}
