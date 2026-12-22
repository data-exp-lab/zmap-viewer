/**
 * Drilled holes from tables (CSV text or parsed rows): where each hole is, what is known about it, and what was measured
 * down it. The tables' layout is not fixed: columns are recognized by name (`detectColumns`), a
 * table without depths is a collar table joined to the others by hole id, and each remaining column
 * is a property (measured along the hole) or metadata (one value per hole). Depths are measured
 * along the hole from the collar, holes are vertical unless azimuth and inclination columns say
 * otherwise, and lengths are kept in feet, as the scene's elevations are.
 */
import { csvParseRows } from 'd3-dsv';
import { pathFromDirections, type HoleDirection } from './holePath.ts';

/** Most rows read from all tables of a set, and most holes: well past hundreds of holes. */
export const MAX_HOLE_ROWS = 5_000_000;
export const MAX_HOLES = 100_000;

export type LengthUnit = 'ft' | 'm';
const FEET: Record<LengthUnit, number> = { ft: 1, m: 1 / 0.3048 };

/** `x` and `y` are projected coordinates (eastings and northings), turned into lon/lat with `toLonLat`. */
export type ColumnRole = 'hole' | 'lat' | 'lon' | 'x' | 'y' | 'elevation' | 'depth' | 'from' | 'to' | 'thickness' | 'totalDepth' | 'azimuth' | 'inclination';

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

/** A point of a hole's path: a measured depth and where it is from the collar, all in feet. */
export interface HoleStation {
  depth: number;
  east: number;
  north: number;
  down: number;
}

export interface Hole {
  id: string;
  lon: number;
  lat: number;
  /** The projected x and y the tables gave, when the hole was placed from those; kept so it can be placed again in another coordinate system. */
  xy?: [number, number];
  /** Ground level at the collar, feet; null when the tables do not say. */
  elevation: number | null;
  /** Deepest depth known: a total depth column, or the deepest value. Feet along the hole. */
  depth: number;
  /** Straight lines between these, sorted by depth, the first at the collar. Absent for a vertical hole. */
  path?: HoleStation[];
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

/** CSV text, or rows already parsed (from a dBASE table, say), every value as text and '' where missing. */
export type HoleTable = {
  /** A file name, for messages and to tell properties of the same name apart. */
  name: string;
} & ({ text: string } | { header: readonly string[]; rows: readonly (readonly string[])[] });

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
  azimuth: ['azimuth', 'azi'],
  inclination: ['inclination', 'incl'],
};
const UNIT_SUFFIX = /(ft|feet|m|meters|metres)$/;
const ANGLE_SUFFIX = /(deg|degrees)$/;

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
      if ((role === 'azimuth' || role === 'inclination') && ROLE_NAMES[role].includes(n.replace(ANGLE_SUFFIX, ''))) return role;
    }
    return undefined;
  };
  header.forEach((name, k) => {
    if (taken.has(k) || ignored.has(normalize(name))) return;
    const role = roleOf(name);
    if (role && roles[role] === undefined) roles[role] = k;
  });
  // One angle alone gives no direction, so such a column is an ordinary property.
  if (roles.azimuth === undefined || roles.inclination === undefined) {
    delete roles.azimuth;
    delete roles.inclination;
  }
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
  /** An inclination that means straight down in these tables, besides -90 (some use 0). */
  verticalInclination?: number;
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

/** A table's column names, for recognising its schema. */
export function holeTableHeader(table: HoleTable): string[] {
  return 'text' in table ? csvHeader(table.text) : table.header.map((h) => h.trim());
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
  rows: (readonly string[])[];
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
    const all = 'text' in t ? csvParseRows(t.text.replace(/^\uFEFF/, '')) : [t.header, ...t.rows];
    const header = (all[0] ?? []).map((h) => h.trim());
    const rows = all.slice(1).filter((r) => r.some((c) => c.trim() !== ''));
    rowCount += rows.length;
    if (rowCount > MAX_HOLE_ROWS) throw new Error(`more than ${MAX_HOLE_ROWS} rows in the hole tables`);
    return { name: t.name, header, rows, roles: detectColumns(header, schema) };
  });

  const holes = new Map<string, Hole>();
  /** Collar columns seen per hole, to warn when tables disagree. */
  const holeOf = (table: ParsedTable, row: readonly string[]): Hole | null => {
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

  const directions = new Map<Hole, HoleDirections>();
  let badInclinations = 0;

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
    // Angles also stay properties or metadata.
    const roleColumns = new Set(Object.entries(roles).flatMap(([role, k]) => (role === 'azimuth' || role === 'inclination' ? [] : [k])));
    const ignored = new Set((schema?.ignore ?? []).map(normalize));
    const others = header.map((_, k) => k).filter((k) => !roleColumns.has(k) && header[k] !== '' && !ignored.has(normalize(header[k])));

    // An empty or reversed interval still says where its hole is, but nothing about what is down it.
    const usable = shape === 'intervals' ? rows.filter((r) => !isEmptyInterval(r, roles)) : rows;
    const isUsable = new Set(usable);
    if (usable.length < rows.length) {
      warnings.push(`${table.name}: ${rows.length - usable.length} intervals that do not end below their start; dropped`);
    }

    // Rows by hole, in the table's order.
    const byHole = new Map<Hole, (readonly string[])[]>();
    let skipped = 0;
    for (const row of rows) {
      const hole = holeOf(table, row);
      if (!hole) {
        skipped++;
        continue;
      }
      if (!isUsable.has(row)) continue;
      let list = byHole.get(hole);
      if (!list) byHole.set(hole, (list = []));
      list.push(row);
    }
    if (skipped) warnings.push(`${table.name}: ${skipped} rows without a hole id or location`);

    if (roles.azimuth !== undefined) {
      const source = shape === 'samples' ? SURVEY : shape === 'intervals' ? INTERVALS : COLLAR;
      for (const [hole, list] of byHole) {
        const angles = list.map((r) => {
          const azimuth = toNumber(r[roles.azimuth!]);
          let inclination = toNumber(r[roles.inclination!]);
          if (inclination === schema?.verticalInclination) inclination = -90;
          if (Math.abs(inclination) > 90) badInclinations++;
          return Number.isFinite(azimuth) && Math.abs(inclination) <= 90 ? { azimuth, inclination } : null;
        });
        const best = directions.get(hole);
        // Of two tables of one kind, the first is used.
        if (best && best.source <= source) continue;
        const found = holeDirections(list, angles, roles, source, toFeet);
        if (found) directions.set(hole, found);
      }
    }

    for (const k of others) {
      const name = header[k];
      const numeric = usable.every((r) => isMissing(r[k]) || Number.isFinite(Number(r[k].trim())));
      const type: ValueType = numeric && usable.some((r) => !isMissing(r[k])) ? 'number' : 'category';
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
  let upward = 0;
  let overlapping = 0;
  for (const hole of located) {
    const found = directions.get(hole);
    if (!found) continue;
    upward += found.upward;
    if (found.overlap) overlapping++;
    const path = pathFromDirections(found.directions, hole.depth);
    if (path) hole.path = path;
  }
  if (badInclinations) warnings.push(`${badInclinations} rows have inclinations beyond 90 degrees; ignored`);
  if (upward) warnings.push(`${upward} rows have upward inclinations`);
  if (overlapping) warnings.push(`${overlapping} holes have overlapping intervals with different directions; the first is used`);
  return { holes: located, properties, meta: [...metaColumns].map(([name, type]) => ({ name, type })), warnings };
}

/** Whether an interval row ends at or above where it starts. A missing depth is not judged. */
function isEmptyInterval(row: readonly string[], roles: Partial<Record<ColumnRole, number>>): boolean {
  if (roles.from !== undefined && roles.to !== undefined) return toNumber(row[roles.to]) <= toNumber(row[roles.from]);
  return toNumber(row[roles.thickness!]) <= 0;
}

/** The depths each row covers, in the table's order: `NaN` where the row does not say. */
function rowDepths(
  rows: (readonly string[])[],
  roles: Partial<Record<ColumnRole, number>>,
  shape: PropertyShape,
  toFeet: number,
): { from: number; to: number }[] {
  let top = 0;
  return rows.map((r) => {
    if (shape === 'samples') {
      const depth = toNumber(r[roles.depth!]) * toFeet;
      return { from: depth, to: depth };
    }
    if (roles.from !== undefined && roles.to !== undefined) {
      return { from: toNumber(r[roles.from]) * toFeet, to: toNumber(r[roles.to]) * toFeet };
    }
    const thickness = toNumber(r[roles.thickness!]) * toFeet;
    const start = roles.from !== undefined ? toNumber(r[roles.from]) * toFeet : top;
    const from = Number.isFinite(start) ? start : top;
    const to = from + thickness;
    if (Number.isFinite(to)) top = to;
    return { from, to };
  });
}

/** Sources of directions, preferred first. */
const SURVEY = 0;
const INTERVALS = 1;
const COLLAR = 2;

interface HoleDirections {
  source: number;
  directions: HoleDirection[];
  /** Rows used that head upward. */
  upward: number;
  /** Whether intervals overlapped with different directions. */
  overlap: boolean;
}

type Angles = Pick<HoleDirection, 'azimuth' | 'inclination'>;

/**
 * The directions down one hole from one table's rows, with the angles of each row (null where
 * either is missing: such a row keeps the direction above it, or vertical at the top). Null when
 * no row has both angles.
 */
function holeDirections(
  rows: (readonly string[])[],
  angles: (Angles | null)[],
  roles: Partial<Record<ColumnRole, number>>,
  source: number,
  toFeet: number,
): HoleDirections | null {
  const out: HoleDirections = { source, directions: [], upward: 0, overlap: false };
  const use = (from: number, a: Angles) => {
    out.directions.push({ from, ...a });
    if (a.inclination > 0) out.upward++;
  };
  if (source === COLLAR) {
    const a = angles.find((v) => v !== null);
    if (!a) return null;
    use(0, a);
    return out;
  }

  const depths = rowDepths(rows, roles, source === SURVEY ? 'samples' : 'intervals', toFeet);
  const spans = depths
    .map((d, k) => ({ ...d, angles: angles[k] }))
    .filter((s) => Number.isFinite(s.from) && Number.isFinite(s.to) && s.to >= s.from)
    .sort((a, b) => a.from - b.from);
  const first = spans.find((s) => s.angles !== null);
  if (!first) return null;
  if (spans[0].from < first.from) out.directions.push({ from: 0, azimuth: 0, inclination: -90 });

  /** The intervals used so far, without overlaps. */
  const used: { from: number; to: number; angles: Angles }[] = [];
  for (const { from, to, angles: a } of spans) {
    if (!a) continue;
    if (source === SURVEY) {
      use(from, a);
      continue;
    }
    for (let k = used.length - 1; k >= 0 && used[k].to > from; k--) {
      if (used[k].from < to && (used[k].angles.azimuth !== a.azimuth || used[k].angles.inclination !== a.inclination)) out.overlap = true;
    }
    const start = Math.max(from, used.length ? used[used.length - 1].to : 0);
    if (to <= start) continue;
    used.push({ from: start, to, angles: a });
    use(start, a);
  }
  return out.directions.length ? out : null;
}

/** One property of one hole from its rows: samples sorted by depth, or intervals (thicknesses added up from the top). */
function holeValues(
  rows: (readonly string[])[],
  roles: Partial<Record<ColumnRole, number>>,
  column: number,
  shape: PropertyShape,
  type: ValueType,
  toFeet: number,
): HoleValues | null {
  const entries: { from: number; to: number; raw: string }[] = [];
  const depths = rowDepths(rows, roles, shape, toFeet);
  rows.forEach((r, k) => {
    const { from, to } = depths[k];
    if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return;
    entries.push({ from, to, raw: r[column]?.trim() ?? '' });
  });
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
