import { describe, expect, it } from 'vitest';
import { readHoleTables, type RegularGrid } from '@data-exp-lab/formats';
import type { LayerData } from '@data-exp-lab/layers';
import { rowRecord } from '@data-exp-lab/tables';
import type { LayerStatus } from '../scene/engine';
import { gridTable, holeTables, layerTables, linesTable, meshTable } from './layerTables';
import { tablesFor } from '../sql/catalog';

/** Scene x/y are lon/lat × 1000: enough to tell the transform was used. */
const transform = {
  lonLatToSceneBatch(xs: Float64Array, ys: Float64Array) {
    for (let k = 0; k < xs.length; k++) {
      xs[k] *= 1000;
      ys[k] *= 1000;
    }
  },
};

const COLLARS = 'hole,lon,lat,elevation,driller\nH1,-89,40,700,Acme\nH2,-88,41,710,Bore Co\n';
const LITH = 'hole,from,to,lith,grade\nH1,0,10,clay,1.5\nH1,10,25,sand,2.5\nH2,0,5,till,\n';
const GAMMA = 'hole,depth,gamma\nH1,2,40\nH1,4,42\n';

const set = readHoleTables([
  { name: 'collars.csv', text: COLLARS },
  { name: 'lith.csv', text: LITH },
  { name: 'gamma.csv', text: GAMMA },
]);

describe('holeTables', () => {
  it('lays a hole set out as header, lithology and samples', () => {
    const t = holeTables(set, transform);
    expect(rowRecord(t.header, 0)).toMatchObject({ hole: 'H1', x: -89000, y: 40000, lon: -89, lat: 40, elevation: 700, depth: 25, driller: 'Acme' });
    expect(t.lithology!.rows).toBe(3);
    expect([0, 1, 2].map((r) => rowRecord(t.lithology!, r))).toEqual([
      { hole: 'H1', from: 0, to: 10, z_from: 700, z_to: 690, x: -89000, y: 40000, lith: 'clay', grade: 1.5 },
      { hole: 'H1', from: 10, to: 25, z_from: 690, z_to: 675, x: -89000, y: 40000, lith: 'sand', grade: 2.5 },
      { hole: 'H2', from: 0, to: 5, z_from: 710, z_to: 705, x: -88000, y: 41000, lith: 'till', grade: null },
    ]);
    expect(rowRecord(t.samples!, 1)).toEqual({ hole: 'H1', depth: 4, z: 696, x: -89000, y: 40000, gamma: 42 });
  });

  it('follows an angled hole, and leaves property names their columns', () => {
    const angled = readHoleTables([
      { name: 'c.csv', text: 'hole,lon,lat,elevation\nA,-89,40,700\n' },
      { name: 's.csv', text: 'hole,depth,azimuth,inclination\nA,0,90,-30\n' },
      { name: 'u.csv', text: 'hole,from,to,Z_from,z_to\nA,0,100,1,a\nA,100,200,2,b\n' },
    ]);
    const path = (x: number) => [
      { depth: 0, east: x, north: 5, down: 0 },
      { depth: 200, east: x + 173, north: 5, down: 100 },
    ];
    const t = holeTables(angled, transform, () => path(10));
    const row = rowRecord(t.lithology!, 1);
    expect(row).toMatchObject({ Z_from: 2, z_to: 'b', y: 5 });
    expect(row.z_from_2).toBeCloseTo(650);
    expect(row.z_to_2).toBeCloseTo(600);
    expect(row.x).toBeCloseTo(96.5);
    // Without a way to place it, its positions are unknown, its elevations not.
    const unplaced = rowRecord(holeTables(angled, transform).lithology!, 1);
    expect(unplaced.x).toBeNull();
    expect(unplaced.z_to_2).toBeCloseTo(600);
  });
});

describe('gridTable and linesTable', () => {
  it('gives a row per node and per vertex, in scene x/y', () => {
    const grid: RegularGrid = { nx: 3, ny: 2, xmin: 10, ymin: 20, dx: 5, dy: 2, values: Float32Array.from([1, 2, 3, 4, NaN, 6]) };
    const g = gridTable({ kind: 'surface', grid });
    expect(g.rows).toBe(6);
    expect(rowRecord(g, 4)).toEqual({ i: 1, j: 1, x: 15, y: 22, z: null });
    const l = linesTable({ kind: 'lines', coordinates: 'lonlat', lines: [[[1, 2], [3, 4]], [[5, 6]]] }, transform);
    expect([0, 1, 2].map((r) => rowRecord(l, r))).toEqual([
      { line: 0, seq: 0, x: 1000, y: 2000 },
      { line: 0, seq: 1, x: 3000, y: 4000 },
      { line: 1, seq: 0, x: 5000, y: 6000 },
    ]);
  });
});

describe('meshTable', () => {
  const mesh = { origin: [0, 0, 0] as [number, number, number], positions: new Float32Array(9), indices: Uint32Array.of(0, 1, 2) };
  const data: Extract<LayerData, { kind: 'mesh' }> = {
    kind: 'mesh',
    // Row 1 is a null shape: it has no feature.
    features: [{ row: 0, mesh }, { row: 2, mesh }],
    table: {
      rows: 3,
      columns: [
        { name: 'UNIT', type: 'category', codes: Int32Array.of(0, -1, 1), categories: ['Granite', 'Basalt'] },
        { name: 'feature', type: 'number', values: Float64Array.of(7, 8, 9) },
      ],
    },
  };

  it('gives a row per feature, with its values in the table', () => {
    const t = meshTable(data);
    expect(t.rows).toBe(2);
    expect([0, 1].map((r) => rowRecord(t, r))).toEqual([
      { feature: 0, UNIT: 'Granite', feature_2: 7 },
      { feature: 1, UNIT: 'Basalt', feature_2: 9 },
    ]);
    expect(meshTable(data)).toBe(t);
  });

  it('is offered to SQL for a mesh layer with a table, and not without one', () => {
    const layer = { id: 'Bodies', label: 'Bodies', kind: 'mesh', origin: 'put', data: 'ready', error: '' } as unknown as LayerStatus;
    const offered = layerTables({ layers: [layer], dataTable: () => null, layerData: () => data, transform: null });
    expect(offered.map((t) => [t.name, t.rows, t.columns.map((c) => c.name)])).toEqual([['bodies', 2, ['feature', 'UNIT', 'feature_2']]]);
    expect(layerTables({ layers: [layer], dataTable: () => null, layerData: () => ({ ...data, table: null }), transform: null })).toEqual([]);
  });
});

describe('layerTables', () => {
  const status = (id: string, kind: LayerStatus['kind'], group?: { id: string; label: string }) =>
    ({ id, label: id, kind, origin: 'dataset', data: 'ready', error: '', ...(group ? { group } : {}) }) as unknown as LayerStatus;

  it('names a table per layer and three per hole set, and makes large ones only when a query names them', () => {
    const big: RegularGrid = { nx: 1000, ny: 1000, xmin: 0, ymin: 0, dx: 1, dy: 1, values: new Float32Array(1_000_000) };
    const holes = { id: 'wells', label: 'Wells' };
    const data: Record<string, LayerData> = {
      top: { kind: 'surface', grid: big },
      wells_H1: { kind: 'hole', hole: set.holes[0], set },
      wells_H2: { kind: 'hole', hole: set.holes[1], set },
    };
    const list = layerTables({
      layers: [status('top', 'surface'), status('wells_H1', 'hole', holes), status('wells_H2', 'hole', holes)],
      dataTable: () => null,
      layerData: (id) => data[id] ?? null,
      transform,
    });
    expect(list.map((t) => [t.name, t.rows, t.eager])).toEqual([
      ['top', 1_000_000, false],
      ['wells_header', 2, true],
      ['wells_lithology', 3, true],
      ['wells_samples', 2, true],
    ]);
    expect([...tablesFor(list, 'SELECT * FROM wells_header', []).keys()]).toEqual(['wells_header', 'wells_lithology', 'wells_samples']);
    expect([...tablesFor(list, 'select avg(z) from TOP', []).keys()]).toContain('top');
    expect([...tablesFor(list, 'SELECT 1', ['top']).keys()]).toContain('top');
  });

  it('makes a hole set\'s tables again when a hole moves', () => {
    const own = readHoleTables([{ name: 'collars.csv', text: COLLARS }]);
    const source = {
      layers: [status('h', 'hole')],
      dataTable: () => null,
      layerData: (): LayerData => ({ kind: 'hole', hole: own.holes[0], set: own }),
      transform,
    };
    const before = layerTables(source)[0].table();
    expect(layerTables(source)[0].table()).toBe(before);
    own.holes[0].lon = -90;
    expect(rowRecord(layerTables(source)[0].table(), 0).lon).toBe(-90);
  });
});
