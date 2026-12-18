import { describe, expect, it } from 'vitest';
import { detectColumns, readHoleTables } from './holes.ts';

const collars = `hole_id,Latitude,Longitude,Elevation (ft),operator,year
A-1,39.10,-88.40,612,Acme,1998
B-2,39.20,-88.30,598.5,Basin Co,2004
C-3,,-88.20,600,Acme,2010
`;
const lithology = `hole_id,from_ft,to_ft,unit
A-1,0,40,Overburden
A-1,40,120.5,Shale
A-1,120.5,300,Sandstone
B-2,0,55,Overburden
B-2,55,"210",Shale
`;
const gamma = `hole_id,depth_ft,gamma_api
A-1,10,30.5
A-1,0,28
A-1,20,NaN
B-2,5,41
`;

describe('detectColumns', () => {
  it('recognizes columns by name, with or without units', () => {
    expect(detectColumns(['Hole ID', 'LAT', 'long', 'Depth (ft)', 'GR'])).toEqual({ hole: 0, lat: 1, lon: 2, depth: 3 });
    expect(detectColumns(['well', 'Top_m', 'Base m', 'Lithology'])).toEqual({ hole: 0, from: 1, to: 2 });
    expect(detectColumns(['name', 'thickness_ft', 'TD'])).toEqual({ hole: 0, thickness: 1, totalDepth: 2 });
  });
});

describe('readHoleTables', () => {
  it('joins a collar table to interval and sample tables by hole id', () => {
    const set = readHoleTables([
      { name: 'collars.csv', text: collars },
      { name: 'lithology.csv', text: lithology },
      { name: 'gamma.csv', text: gamma },
    ]);
    expect(set.holes.map((h) => h.id)).toEqual(['A-1', 'B-2']);
    expect(set.warnings).toEqual(['hole C-3: no valid latitude and longitude; left out']);
    expect(set.properties).toEqual([
      { name: 'unit', shape: 'intervals', type: 'category' },
      { name: 'gamma_api', shape: 'samples', type: 'number' },
    ]);
    expect(set.meta).toEqual([
      { name: 'operator', type: 'category' },
      { name: 'year', type: 'number' },
    ]);
    const a = set.holes[0];
    expect([a.lat, a.lon, a.elevation, a.depth]).toEqual([39.1, -88.4, 612, 300]);
    expect(a.meta).toEqual({ operator: 'Acme', year: 1998 });
    expect([...a.values.unit.from]).toEqual([0, 40, 120.5]);
    expect(a.values.unit.categories).toEqual(['Overburden', 'Shale', 'Sandstone']);
    // Samples sorted by depth; NaN kept as missing.
    expect([...a.values.gamma_api.from]).toEqual([0, 10, 20]);
    expect([...a.values.gamma_api.numbers!]).toEqual([28, 30.5, NaN]);
    expect(set.holes[1].depth).toBe(210);
  });

  it('builds intervals from thicknesses, converts metres, and takes holes by location without ids', () => {
    const text = `Latitude,Longitude,Elevation_m,Thickness_m,Layer,Porosity
39.1,-88.4,180,10,Clay,0.31
39.1,-88.4,180,5,Sand,0.22
39.2,-88.3,190,20,Clay,0.3
`;
    const set = readHoleTables([{ name: 'layers.csv', text }], { unit: 'm' });
    expect(set.holes).toHaveLength(2);
    const h = set.holes[0];
    expect(h.elevation).toBeCloseTo(180 / 0.3048, 6);
    expect(h.values.Layer.from[0]).toBe(0);
    expect(h.values.Layer.from[1] * 0.3048).toBeCloseTo(10, 9);
    expect(h.values.Layer.to[1] * 0.3048).toBeCloseTo(15, 9);
    expect(h.values.Porosity.numbers![1]).toBe(0.22);
    expect(set.properties.map((p) => [p.name, p.shape, p.type])).toEqual([
      ['Layer', 'intervals', 'category'],
      ['Porosity', 'intervals', 'number'],
    ]);
  });

  it('leaves out tables it cannot place and keeps properties of the same name apart', () => {
    const set = readHoleTables([
      { name: 'x.csv', text: 'a,b\n1,2\n' },
      { name: 'one.csv', text: 'hole,lat,lon,depth,value\nH,39,-88,1,5\nH,39,-88,2,6\n' },
      { name: 'two.csv', text: 'hole,depth,value\nH,1,7\nH,3,8\n' },
    ]);
    expect(set.warnings[0]).toContain('x.csv');
    expect(set.properties.map((p) => p.name)).toEqual(['value', 'two.csv: value']);
    expect(set.holes[0].depth).toBe(3);
  });
});
