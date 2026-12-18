import { describe, expect, it } from 'vitest';
import { readHoleTables, type RegularGrid } from '@data-exp-lab/formats';
import type { LayerData } from '@data-exp-lab/layers';
import { rowRecord } from '@data-exp-lab/tables';
import type { LayerStatus } from '../scene/engine';
import { gridTable, holeTables, layerTables, linesTable } from './layerTables';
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
      { hole: 'H1', from: 0, to: 10, lith: 'clay', grade: 1.5 },
      { hole: 'H1', from: 10, to: 25, lith: 'sand', grade: 2.5 },
      { hole: 'H2', from: 0, to: 5, lith: 'till', grade: null },
    ]);
    expect(rowRecord(t.samples!, 1)).toEqual({ hole: 'H1', depth: 4, gamma: 42 });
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
