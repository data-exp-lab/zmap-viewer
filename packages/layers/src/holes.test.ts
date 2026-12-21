import { describe, expect, it } from 'vitest';
import { readHoleTables } from '@data-exp-lab/formats';
import { holeGeometry } from './holes.ts';

const set = readHoleTables([
  { name: 'u.csv', text: 'hole,lat,lon,elev,from,to,unit,phi\nA,39,-88,600,0,40,Drift,0.3\nA,,,,40,100,Shale,0.2\n' },
  { name: 'g.csv', text: 'hole,depth,gr\nA,0,30\nA,10,NaN\nA,20,90\n' },
]);
const hole = set.holes[0];

describe('holeGeometry', () => {
  it('draws intervals as segments colored per cell, by category or by number', () => {
    const colors = new Map([['Drift', '#ff0000']]);
    const cat = holeGeometry({ kind: 'category', values: hole.values.unit, colors })!;
    expect([...cat.depths]).toEqual([0, 40, 40, 100]);
    expect([...cat.cells]).toEqual([2, 0, 1, 2, 2, 3]);
    // Shale has no color in the map: the missing color, gray.
    expect([...cat.rgb!]).toEqual([255, 0, 0, 128, 128, 128]);
    const num = holeGeometry({ kind: 'number', values: hole.values.phi, samples: false, colormap: 'Grayscale', range: [0, 1] })!;
    expect(num.perPoint).toBe(false);
    expect([...num.scalars!]).toEqual([Math.fround(0.3), Math.fround(0.2)]);
  });

  it('draws samples as one polyline colored per point', () => {
    const g = holeGeometry({ kind: 'number', values: hole.values.gr, samples: true, colormap: 'Grayscale', range: [0, 100] })!;
    expect([...g.cells]).toEqual([3, 0, 1, 2]);
    expect(g.perPoint).toBe(true);
    expect(holeGeometry({ kind: 'none' })).toBeNull();
  });

  it('adds a point at a bend inside an interval, which stays one cell of one color', () => {
    const colors = new Map([['Drift', '#ff0000']]);
    const g = holeGeometry({ kind: 'category', values: hole.values.unit, colors }, [60])!;
    expect([...g.depths]).toEqual([0, 40, 40, 60, 100]);
    expect([...g.cells]).toEqual([2, 0, 1, 3, 2, 3, 4]);
    expect(g.rgb).toHaveLength(6);
  });

  it('adds points to samples at bends between them, interpolating the value', () => {
    const g = holeGeometry({ kind: 'number', values: hole.values.gr, samples: true, colormap: 'Grayscale', range: [0, 100] }, [15, 500])!;
    expect([...g.depths]).toEqual([0, 10, 15, 20]);
    expect([...g.cells]).toEqual([4, 0, 1, 2, 3]);
    expect([...g.scalars!]).toEqual([30, NaN, NaN, 90]);
    const between = holeGeometry({ kind: 'number', values: hole.values.gr, samples: true, colormap: 'Grayscale', range: [0, 100] }, [5])!;
    expect([...between.depths]).toEqual([0, 5, 10, 20]);
  });
});
