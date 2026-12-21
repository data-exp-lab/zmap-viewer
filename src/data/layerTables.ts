/**
 * Every layer's data as tables: the one place SQL and Python get rows from, so both see the same.
 *
 * - a data layer: the table it read;
 * - points: `x, y, z` (scene CRS, feet) and the channels;
 * - a hole set: `<set>_header` (one row per hole) and `<set>_lithology` (one row per interval),
 *   as GEOSTORM names them, and `<set>_samples` (one row per depth) when it has sampled values;
 * - a surface: `<id>` with a row per grid node (`i, j, x, y, z`);
 * - lines: `<id>` with a row per vertex (`line, seq, x, y`);
 * - a mesh layer with a table: `<id>` with a row per feature (`feature`, then the table's columns).
 *
 * Tables are made when first asked for (a grid can be millions of rows), once per data object.
 */
import { holeOffsetAt, type Hole, type HoleSet, type HoleStation } from '@data-exp-lab/formats';
import type { SceneTransform } from '@data-exp-lab/geo';
import type { LayerData, PointCloudData } from '@data-exp-lab/layers';
import type { Column, ColumnTable } from '@data-exp-lab/tables';
import type { LayerStatus } from '../scene/engine';

/** A column's name and type, and for categories how many values: known without making the table. */
export interface ColumnShape {
  name: string;
  type: Column['type'];
  categories?: number;
}

export interface LayerTable {
  /** Unique among the tables, a plain SQL identifier. */
  name: string;
  /** The layer it comes from; for a hole set, its first hole. */
  layer: string;
  label: string;
  rows: number;
  columns: ColumnShape[];
  /** Made on first call, then the same object while the data is. */
  table(): ColumnTable;
  /** Cheap to hold: made already, or small. Large tables are made only when a query names them. */
  eager: boolean;
  /** The data it is made from: the same object while the table is the same. */
  token: object;
}

/** A table that is no layer's: read from a file, or a modifier's output. */
export interface StandaloneTable {
  id: string;
  label: string;
  table: ColumnTable;
}

export interface LayerTableSource {
  layers: readonly LayerStatus[];
  dataTable(id: string): ColumnTable | null;
  layerData(id: string): LayerData | null;
  transform: Pick<SceneTransform, 'lonLatToSceneBatch'> | null;
  /** A hole's path in the scene (`east` and `north` are x and y); null when it cannot be placed. */
  holePath?(hole: Hole, set: HoleSet): HoleStation[] | null;
  tables?: readonly StandaloneTable[];
}

/** Most rows a table is made eagerly with. */
const EAGER_ROWS = 100_000;

/** A table name for an id: lower case, [a-z0-9_], not starting with a digit. */
export function tableName(id: string): string {
  const s = id.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  return /^[a-z_]/.test(s) ? s : `t_${s}`;
}

const shapeOf = (t: ColumnTable): ColumnShape[] =>
  t.columns.map((c) => (c.type === 'category' ? { name: c.name, type: c.type, categories: c.categories.length } : { name: c.name, type: c.type }));

/** One object per key object, made once. */
function memo<K extends object, V>(make: (k: K) => V): (k: K) => V {
  const cache = new WeakMap<K, V>();
  return (k) => {
    let v = cache.get(k);
    if (v === undefined) {
      v = make(k);
      cache.set(k, v);
    }
    return v;
  };
}

/** Builds a category column from strings; '' and null are missing. */
function categoryColumn(name: string, values: readonly (string | null)[]): Column {
  const index = new Map<string, number>();
  const categories: string[] = [];
  const codes = new Int32Array(values.length);
  values.forEach((v, r) => {
    if (v === null || v === '') {
      codes[r] = -1;
      return;
    }
    let k = index.get(v);
    if (k === undefined) {
      k = categories.length;
      categories.push(v);
      index.set(v, k);
    }
    codes[r] = k;
  });
  return { name, type: 'category', codes, categories };
}

/** Names made unique against `taken` by a suffix. */
function uniqueName(name: string, taken: Set<string>): string {
  let n = name;
  for (let k = 2; taken.has(n.toLowerCase()); k++) n = `${name}_${k}`;
  taken.add(n.toLowerCase());
  return n;
}

export const pointsTable = memo((points: PointCloudData): ColumnTable => {
  const n = points.elevations.length;
  const axis = (k: 0 | 1) => Float64Array.from({ length: n }, (_, i) => points.positions[3 * i + k] + points.origin[k]);
  const taken = new Set(['x', 'y', 'z']);
  return {
    rows: n,
    columns: [
      { name: 'x', type: 'number', values: axis(0) },
      { name: 'y', type: 'number', values: axis(1) },
      { name: 'z', type: 'number', values: Float64Array.from(points.elevations) },
      ...(points.channels ?? []).map((c) => ({ ...c, name: uniqueName(taken.has(c.name.toLowerCase()) ? `${c.name}_channel` : c.name, taken) })),
    ],
  };
});

/** A surface's nodes: column i, row j (from ymin), x, y, and z in feet (null where empty). */
export const gridTable = memo((data: Extract<LayerData, { kind: 'surface' }>): ColumnTable => {
  const { nx, ny, xmin, ymin, dx, dy, values } = data.grid;
  const n = nx * ny;
  const i = new Float64Array(n);
  const j = new Float64Array(n);
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  for (let r = 0; r < n; r++) {
    i[r] = r % nx;
    j[r] = Math.floor(r / nx);
    x[r] = xmin + i[r] * dx;
    y[r] = ymin + j[r] * dy;
  }
  return {
    rows: n,
    columns: [
      { name: 'i', type: 'number', values: i },
      { name: 'j', type: 'number', values: j },
      { name: 'x', type: 'number', values: x },
      { name: 'y', type: 'number', values: y },
      { name: 'z', type: 'number', values: Float64Array.from(values) },
    ],
  };
});

/** Line vertices in scene x/y: which line, and the vertex's place along it. */
export function linesTable(data: Extract<LayerData, { kind: 'lines' }>, transform: LayerTableSource['transform']): ColumnTable {
  const n = data.lines.reduce((s, l) => s + l.length, 0);
  const line = new Float64Array(n);
  const seq = new Float64Array(n);
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  let r = 0;
  data.lines.forEach((l, k) => {
    l.forEach(([px, py], s) => {
      line[r] = k;
      seq[r] = s;
      x[r] = px;
      y[r] = py;
      r++;
    });
  });
  if (data.coordinates === 'lonlat') {
    if (!transform) throw new Error('lines in lon/lat need the coordinate system');
    transform.lonLatToSceneBatch(x, y);
  }
  return {
    rows: n,
    columns: [
      { name: 'line', type: 'number', values: line },
      { name: 'seq', type: 'number', values: seq },
      { name: 'x', type: 'number', values: x },
      { name: 'y', type: 'number', values: y },
    ],
  };
}
const linesTables = new WeakMap<object, ColumnTable>();

/** A mesh layer's table, a row per drawn feature: its index in `features`, then its row's values. */
export const meshTable = memo((data: Extract<LayerData, { kind: 'mesh' }>): ColumnTable => {
  const rows = data.features.map((f) => f.row);
  const taken = new Set(['feature']);
  const columns: Column[] = (data.table?.columns ?? []).map((c) => {
    const name = uniqueName(c.name, taken);
    return c.type === 'number'
      ? { name, type: 'number', values: Float64Array.from(rows, (r) => c.values[r] ?? NaN) }
      : { name, type: 'category', categories: [...c.categories], codes: Int32Array.from(rows, (r) => c.codes[r] ?? -1) };
  });
  return { rows: rows.length, columns: [{ name: 'feature', type: 'number', values: Float64Array.from(rows, (_, k) => k) }, ...columns] };
});

export interface HoleTables {
  header: ColumnTable;
  lithology: ColumnTable | null;
  samples: ColumnTable | null;
}

/**
 * A hole set as GEOSTORM lays it out: a header row per hole (id, position, elevation, depth and
 * the per-hole metadata), a lithology row per interval (the interval properties side by side,
 * matched by from and to), and a sample row per depth for sampled properties. Depths are feet along
 * the hole. Intervals and samples also get the elevation of each depth, and the scene x/y at the
 * top of the interval or at the sample.
 */
export function holeTables(set: HoleSet, transform: LayerTableSource['transform'], holePath?: LayerTableSource['holePath']): HoleTables {
  const holes = set.holes;
  const xs = Float64Array.from(holes, (h) => h.lon);
  const ys = Float64Array.from(holes, (h) => h.lat);
  if (transform) transform.lonLatToSceneBatch(xs, ys);
  const taken = new Set(['hole', 'x', 'y', 'lon', 'lat', 'elevation', 'depth']);
  const header: ColumnTable = {
    rows: holes.length,
    columns: [
      categoryColumn('hole', holes.map((h) => h.id)),
      { name: 'x', type: 'number', values: transform ? xs : new Float64Array(holes.length).fill(NaN) },
      { name: 'y', type: 'number', values: transform ? ys : new Float64Array(holes.length).fill(NaN) },
      { name: 'lon', type: 'number', values: Float64Array.from(holes, (h) => h.lon) },
      { name: 'lat', type: 'number', values: Float64Array.from(holes, (h) => h.lat) },
      { name: 'elevation', type: 'number', values: Float64Array.from(holes, (h) => h.elevation ?? NaN) },
      { name: 'depth', type: 'number', values: Float64Array.from(holes, (h) => h.depth) },
      ...set.meta.map((m): Column => {
        const name = uniqueName(m.name, taken);
        return m.type === 'number'
          ? { name, type: 'number', values: Float64Array.from(holes, (h) => (typeof h.meta[m.name] === 'number' ? (h.meta[m.name] as number) : NaN)) }
          : categoryColumn(name, holes.map((h) => (h.meta[m.name] === undefined ? null : String(h.meta[m.name]))));
      }),
    ],
  };
  const paths = new Map<Hole, HoleStation[] | null>();
  const collars = new Map(holes.map((h, k) => [h, k]));
  /** A vertical hole needs no placing beyond its collar's. */
  const pathOf = (hole: Hole): HoleStation[] | null => {
    let path = paths.get(hole);
    if (path === undefined) {
      const k = collars.get(hole)!;
      const [x, y] = transform ? [xs[k], ys[k]] : [NaN, NaN];
      path = hole.path
        ? (holePath?.(hole, set) ?? null)
        : [
            { depth: 0, east: x, north: y, down: 0 },
            { depth: 1, east: x, north: y, down: 1 },
          ];
      paths.set(hole, path);
    }
    return path;
  };
  const byShape = (shape: 'intervals' | 'samples'): ColumnTable | null => {
    const props = set.properties.filter((p) => p.shape === shape);
    if (props.length === 0) return null;
    // The rows: each hole's distinct (from, to), in depth order.
    const rows: { hole: string; from: number; to: number; at: Map<string, number> }[] = [];
    for (const h of holes) {
      const keyed = new Map<string, (typeof rows)[number]>();
      for (const p of props) {
        const v = h.values[p.name];
        if (!v) continue;
        for (let k = 0; k < v.from.length; k++) {
          const key = `${v.from[k]}/${v.to[k]}`;
          let row = keyed.get(key);
          if (!row) {
            row = { hole: h.id, from: v.from[k], to: v.to[k], at: new Map() };
            keyed.set(key, row);
          }
          row.at.set(p.name, k);
        }
      }
      rows.push(...[...keyed.values()].sort((a, b) => a.from - b.from || a.to - b.to));
    }
    const holeOf = new Map(holes.map((h) => [h.id, h]));
    const used = new Set(shape === 'intervals' ? ['hole', 'from', 'to'] : ['hole', 'depth']);
    const values = props.map((p): Column => {
      const name = uniqueName(p.name, used);
      const pick = (row: (typeof rows)[number]) => {
        const k = row.at.get(p.name);
        return k === undefined ? undefined : holeOf.get(row.hole)!.values[p.name];
      };
      if (p.type === 'number') {
        return { name, type: 'number', values: Float64Array.from(rows, (row) => pick(row)?.numbers?.[row.at.get(p.name)!] ?? NaN) };
      }
      return categoryColumn(name, rows.map((row) => pick(row)?.categories?.[row.at.get(p.name)!] ?? null));
    });
    const depthColumns: Column[] =
      shape === 'intervals'
        ? [
            { name: 'from', type: 'number', values: Float64Array.from(rows, (r) => r.from) },
            { name: 'to', type: 'number', values: Float64Array.from(rows, (r) => r.to) },
          ]
        : [{ name: 'depth', type: 'number', values: Float64Array.from(rows, (r) => r.from) }];
    // The properties have their names first: these take others when one is in the way.
    const geometry = (name: string, value: (row: (typeof rows)[number]) => number): Column => ({
      name: uniqueName(name, used),
      type: 'number',
      values: Float64Array.from(rows, value),
    });
    const elevation = (row: (typeof rows)[number], depth: number) => {
      const hole = holeOf.get(row.hole)!;
      return (hole.elevation ?? NaN) - holeOffsetAt(hole, depth)[2];
    };
    const position = (row: (typeof rows)[number]) => {
      const path = pathOf(holeOf.get(row.hole)!);
      return path ? holeOffsetAt({ path }, row.from) : [NaN, NaN];
    };
    const located: Column[] = [
      ...(shape === 'intervals'
        ? [geometry('z_from', (r) => elevation(r, r.from)), geometry('z_to', (r) => elevation(r, r.to))]
        : [geometry('z', (r) => elevation(r, r.from))]),
      geometry('x', (r) => position(r)[0]),
      geometry('y', (r) => position(r)[1]),
    ];
    return { rows: rows.length, columns: [categoryColumn('hole', rows.map((r) => r.hole)), ...depthColumns, ...located, ...values] };
  };
  return { header, lithology: byShape('intervals'), samples: byShape('samples') };
}
/** By set, with where its holes were when made: a hole placed again (another CRS) makes them again. */
const holeSetTables = new WeakMap<HoleSet, { at: string; tables: HoleTables }>();

/** A table made later, with its shape known now. */
function lazy(name: string, layer: string, label: string, rows: number, columns: ColumnShape[], token: object, make: () => ColumnTable): LayerTable {
  let made: ColumnTable | null = null;
  return { name, layer, label, rows, columns, eager: rows <= EAGER_ROWS, token, table: () => (made ??= make()) };
}

const ready = (t: ColumnTable, name: string, layer: string, label: string, token: object = t): LayerTable => ({
  name,
  layer,
  label,
  rows: t.rows,
  columns: shapeOf(t),
  eager: true,
  token,
  table: () => t,
});

/** Every table there is now, with names unique among them. */
export function layerTables(source: LayerTableSource): LayerTable[] {
  const out: LayerTable[] = [];
  const used = new Set<string>();
  const nameFor = (id: string): string => uniqueName(tableName(id), used);
  const seenSets = new Set<HoleSet>();
  for (const t of source.tables ?? []) out.push(ready(t.table, nameFor(t.id), t.id, t.label));
  for (const layer of source.layers) {
    if (layer.data !== 'ready') continue;
    const own = source.dataTable(layer.id);
    if (own) {
      out.push(ready(own, nameFor(layer.id), layer.id, layer.label));
      continue;
    }
    const data = source.layerData(layer.id);
    if (!data) continue;
    switch (data.kind) {
      case 'points':
        out.push(ready(pointsTable(data.points), nameFor(layer.id), layer.id, layer.label, data.points));
        break;
      case 'surface': {
        const { nx, ny } = data.grid;
        const cols: ColumnShape[] = ['i', 'j', 'x', 'y', 'z'].map((name) => ({ name, type: 'number' }));
        out.push(lazy(nameFor(layer.id), layer.id, `${layer.label}: grid nodes`, nx * ny, cols, data, () => gridTable(data)));
        break;
      }
      case 'lines': {
        const rows = data.lines.reduce((s, l) => s + l.length, 0);
        const cols: ColumnShape[] = ['line', 'seq', 'x', 'y'].map((name) => ({ name, type: 'number' }));
        out.push(
          lazy(nameFor(layer.id), layer.id, `${layer.label}: vertices`, rows, cols, data, () => {
            let t = linesTables.get(data);
            if (!t) linesTables.set(data, (t = linesTable(data, source.transform)));
            return t;
          }),
        );
        break;
      }
      case 'mesh':
        if (data.table) out.push(ready(meshTable(data), nameFor(layer.id), layer.id, `${layer.label}: a row per feature`, data));
        break;
      case 'hole': {
        if (seenSets.has(data.set)) break;
        seenSets.add(data.set);
        const at = data.set.holes.map((h) => `${h.lon},${h.lat}`).join(';');
        let known = holeSetTables.get(data.set);
        if (known?.at !== at) holeSetTables.set(data.set, (known = { at, tables: holeTables(data.set, source.transform, source.holePath) }));
        const tables = known.tables;
        const setId = layer.group?.id ?? layer.id;
        const setLabel = layer.group?.label ?? layer.label;
        out.push(ready(tables.header, nameFor(`${setId}_header`), layer.id, `${setLabel}: a row per hole`, tables));
        if (tables.lithology) out.push(ready(tables.lithology, nameFor(`${setId}_lithology`), layer.id, `${setLabel}: a row per interval`, tables));
        if (tables.samples) out.push(ready(tables.samples, nameFor(`${setId}_samples`), layer.id, `${setLabel}: a row per sample`, tables));
        break;
      }
      default:
        break;
    }
  }
  return out;
}
