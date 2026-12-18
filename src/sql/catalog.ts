/**
 * The tables a SQL query can read: each loaded `data` layer's table (every row it read), and each
 * other point layer's points (x, y, z in scene units and feet, and its channels).
 */
import type { LayerData, PointCloudData } from '@data-exp-lab/layers';
import type { ColumnTable } from '@data-exp-lab/tables';
import type { LayerStatus } from '../scene/engine';
import { tableName } from './database';

export interface CatalogSource {
  layers: readonly LayerStatus[];
  dataTable(id: string): ColumnTable | null;
  layerData(id: string): LayerData | null;
}

export interface CatalogTable {
  name: string;
  layer: string;
  label: string;
  table: ColumnTable;
}

const pointTables = new WeakMap<PointCloudData, ColumnTable>();

/** A point layer's points as a table, the same object for the same points. */
export function pointsTable(points: PointCloudData): ColumnTable {
  const known = pointTables.get(points);
  if (known) return known;
  const n = points.elevations.length;
  const axis = (k: 0 | 1) => Float64Array.from({ length: n }, (_, i) => points.positions[3 * i + k] + points.origin[k]);
  const reserved = new Set(['x', 'y', 'z']);
  const table: ColumnTable = {
    rows: n,
    columns: [
      { name: 'x', type: 'number', values: axis(0) },
      { name: 'y', type: 'number', values: axis(1) },
      { name: 'z', type: 'number', values: Float64Array.from(points.elevations) },
      ...(points.channels ?? []).map((c) => (reserved.has(c.name.toLowerCase()) ? { ...c, name: `${c.name}_channel` } : c)),
    ],
  };
  pointTables.set(points, table);
  return table;
}

/** Every table there is now, with names unique among them. */
export function catalog(source: CatalogSource): CatalogTable[] {
  const out: CatalogTable[] = [];
  const used = new Set<string>();
  for (const layer of source.layers) {
    if (layer.data !== 'ready') continue;
    let table = source.dataTable(layer.id);
    if (!table && layer.kind === 'points') {
      const data = source.layerData(layer.id);
      if (data?.kind === 'points') table = pointsTable(data.points);
    }
    if (!table) continue;
    const base = tableName(layer.id);
    let name = base;
    for (let k = 2; used.has(name); k++) name = `${base}_${k}`;
    used.add(name);
    out.push({ name, layer: layer.id, label: layer.label, table });
  }
  return out;
}

/** A name as SQL: bare when it is a plain identifier, otherwise double-quoted. */
export function sqlIdentifier(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `"${name.replace(/"/g, '""')}"`;
}

/** What a column holds, in a few characters: `number`, or `category` and how many values. */
export function columnSummary(c: ColumnTable['columns'][number]): string {
  return c.type === 'number' ? 'number' : `category, ${c.categories.length.toLocaleString('en-US')} values`;
}
