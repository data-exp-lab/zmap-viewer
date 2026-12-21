import { describe, expect, it } from 'vitest';
import { readHoleTables } from '@data-exp-lab/formats';
import { HoleLayer } from './holeLayer.ts';

const set = readHoleTables([
  { name: 'u.csv', text: 'hole,lat,lon,elev,from,to,unit,phi\nA,39,-88,600,0,40,Drift,0.3\nA,,,,40,100,Shale,0.2\n' },
  { name: 'g.csv', text: 'hole,depth,gr\nA,0,30\nA,10,NaN\nA,20,90\n' },
]);
const hole = set.holes[0];

const vertical = (x: number, y: number) => [
  { depth: 0, east: x, north: y, down: 0 },
  { depth: 1, east: x, north: y, down: 1 },
];
/** East at 45 degrees to 50 ft, then straight down. */
const bent = [
  { depth: 0, east: 150, north: 260, down: 0 },
  { depth: 50, east: 180, north: 260, down: 40 },
  { depth: 60, east: 180, north: 260, down: 50 },
];

describe('HoleLayer', () => {
  it('hangs from its collar and redraws when the collar moves', () => {
    const layer = new HoleLayer('h', [100, 200, 0], vertical(150, 260), hole.depth);
    layer.setCollar(600);
    expect(layer.ends).toEqual([
      [150, 260, 600],
      [150, 260, 500],
    ]);
    layer.setColoring({ kind: 'category', values: hole.values.unit, colors: new Map() });
    expect(layer.valuePointCount).toBe(4);
    layer.setCollar(612);
    expect(layer.ends[0][2]).toBe(612);
    layer.dispose();
  });

  it('follows a bent path from the collar past its last station to total depth', () => {
    const layer = new HoleLayer('h', [100, 200, 0], bent, hole.depth);
    layer.setCollar(600);
    expect(layer.ends).toEqual([
      [150, 260, 600],
      [180, 260, 560],
      [180, 260, 510],
    ]);
    // The second interval (40 to 100 ft) crosses the bend and takes a point there.
    layer.setColoring({ kind: 'category', values: hole.values.unit, colors: new Map() });
    expect(layer.valuePointCount).toBe(5);
    layer.setPath(vertical(150, 260));
    expect(layer.ends).toHaveLength(2);
    expect(layer.valuePointCount).toBe(4);
    layer.dispose();
  });
});
