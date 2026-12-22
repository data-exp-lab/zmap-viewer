import { describe, expect, it } from 'vitest';
import { csvHeader, findHoleSchema, readHoleTables, type ToLonLat } from './holes.ts';
import { ARCGIS_CORE_INTERVALS, HOLE_SCHEMAS, ISGS_GEOSTORM } from './holeSchemas.ts';

// Made-up rows in the GEOSTORM column layout; the positions are arbitrary metres.
const COMBINED = [
  '"api","Bore_ID","fmtop","fmbase","fmtop_m","fmbase_m","UTM_X","UTM_Y","LITHOLOGY","COLOR","CONSISTENCY","MOD1","MOD2","INTERPRETED","VALUE","CODE","ELEV_FT","ELEV_M"',
  '"120000001","T-1",0,12,0,3.66,300000,4600000,"clay","brown","stiff","silty","","Till",1,"CL",900,274.32',
  '"120000001","T-1",12,30,3.66,9.14,300000,4600000,"sand","gray","loose","","fine","Sand and gravel",2,"SP",900,274.32',
  '"120000002","T-2",0,20,0,6.10,301000,4601000,"clay","gray","soft","","","Till",1,"CL",880,268.22',
].join('\n');
const COLLAR = ['API,UTM_X,UTM_Y,BORE_ID,TD,ELEV_FT', '120000001,300000,4600000,T-1,35,900', '120000002,301000,4601000,T-2,20,880'].join('\n');
const GEOL = [
  'api,fmtop,fmbase,LITHOLOGY,COLOR,CONSISTENCY,MOD1,MOD2,INTERPRETED',
  '120000001,0,12,clay,brown,stiff,silty,,Till',
  '120000001,12,30,sand,gray,loose,,fine,Sand and gravel',
  '120000002,0,20,clay,gray,soft,,,Till',
].join('\n');

/** A stand-in projection: kilometres from an origin as hundredths of a degree. */
const toLonLat: ToLonLat = (x, y) => {
  for (let k = 0; k < x.length; k++) {
    x[k] = -89 + (x[k] - 300000) / 100000;
    y[k] = 41 + (y[k] - 4600000) / 100000;
  }
};

describe('ISGS GEOSTORM schema', () => {
  it('recognises both table forms, and not other tables', () => {
    expect(findHoleSchema(HOLE_SCHEMAS, [csvHeader(COMBINED)])).toBe(ISGS_GEOSTORM);
    expect(findHoleSchema(HOLE_SCHEMAS, [csvHeader(COLLAR), csvHeader(GEOL)])).toBe(ISGS_GEOSTORM);
    expect(findHoleSchema(HOLE_SCHEMAS, [['hole', 'lat', 'lon'], csvHeader(GEOL)])).toBeNull();
    expect(findHoleSchema(HOLE_SCHEMAS, [])).toBeNull();
  });

  it('reads the combined table: intervals in feet, UTM placed, metre columns left out', () => {
    const set = readHoleTables([{ name: 'combined.csv', text: COMBINED }], { schema: ISGS_GEOSTORM, toLonLat });
    expect(set.warnings).toEqual([]);
    expect(set.holes.map((h) => h.id)).toEqual(['120000001', '120000002']);
    const [a] = set.holes;
    expect(a.lon).toBeCloseTo(-89);
    expect(a.lat).toBeCloseTo(41);
    expect(a.elevation).toBe(900);
    expect(a.depth).toBe(30);
    expect(a.meta.Bore_ID).toBe('T-1');
    expect(set.properties[0]).toEqual({ name: 'INTERPRETED', shape: 'intervals', type: 'category' });
    expect(set.properties[1].name).toBe('LITHOLOGY');
    const names = [...set.properties.map((p) => p.name), ...set.meta.map((m) => m.name)];
    for (const gone of ['fmtop_m', 'fmbase_m', 'ELEV_M', 'UTM_X', 'UTM_Y']) expect(names).not.toContain(gone);
    expect(a.values.INTERPRETED.categories).toEqual(['Till', 'Sand and gravel']);
    expect(Array.from(a.values.INTERPRETED.to)).toEqual([12, 30]);
  });

  it('reads header and lithology tables joined by API number', () => {
    const set = readHoleTables(
      [
        { name: 'collar.csv', text: COLLAR },
        { name: 'geol.csv', text: GEOL },
      ],
      { schema: ISGS_GEOSTORM, toLonLat },
    );
    expect(set.warnings).toEqual([]);
    const a = set.holes.find((h) => h.id === '120000001')!;
    expect(a.depth).toBe(35);
    expect(a.elevation).toBe(900);
    expect(a.meta.BORE_ID).toBe('T-1');
    expect(a.lon).toBeCloseTo(-89);
    expect(set.properties[0].name).toBe('INTERPRETED');
  });

  it('says when holes have x and y but nothing to place them with, and keeps them to be placed later', () => {
    const set = readHoleTables([{ name: 'combined.csv', text: COMBINED }], { schema: ISGS_GEOSTORM });
    expect(set.warnings).toEqual(['2 holes have x and y but no coordinate system to place them with']);
    expect(set.holes.map((h) => [h.id, Number.isNaN(h.lon), h.xy !== undefined])).toEqual([
      ['120000001', true, true],
      ['120000002', true, true],
    ]);
  });

  it('keeps the x and y it placed each hole from', () => {
    const set = readHoleTables([{ name: 'combined.csv', text: COMBINED }], { schema: ISGS_GEOSTORM, toLonLat });
    expect(set.holes[0].xy).toEqual([300000, 4600000]);
  });
});

// Made-up holes: A is vertical, B angled, C bends from vertical to 45 degrees.
const CORE_HEADER = 'ORIG_FID,index,HoleID,FromFt,ToFt,Azimuth,Inclinatio,TopElevati,Easting,Northing,X1,Y1,Z1,X2,Y2,Z2,dMD,dX,dY,dZ,BUFF_DIST,BUFF_QUAL,Borehole_W,Descriptio';
const core = (hole: string, from: number, to: number, azimuth: number, inclination: number, description: string): string =>
  [1, 0, hole, from, to, azimuth, inclination, 500, 300000, 4600000, 9, 9, 9, 8, 8, 8, to - from, 1, 1, 1, 5, 6, 7, description].join(',');
const CORES = [
  CORE_HEADER,
  core('A', 0, 100, 0, 0, 'clay'),
  core('B', 0, 100, 90, -30, 'sand'),
  core('C', 0, 50, 0, 0, 'clay'),
  core('C', 50, 150, 180, -45, 'shale'),
].join('\n');

describe('ArcGIS angled core interval schema', () => {
  const read = (text: string) => readHoleTables([{ name: 'cores.csv', text }], { schema: ARCGIS_CORE_INTERVALS, toLonLat });

  it('is recognised, and GEOSTORM tables still are', () => {
    expect(findHoleSchema(HOLE_SCHEMAS, [csvHeader(CORES)])).toBe(ARCGIS_CORE_INTERVALS);
    expect(findHoleSchema(HOLE_SCHEMAS, [csvHeader(COLLAR), csvHeader(GEOL)])).toBe(ISGS_GEOSTORM);
  });

  it('reads vertical, angled and bending holes from the angles, ignoring the endpoints', () => {
    const set = read(CORES);
    expect(set.warnings).toEqual([]);
    const [a, b, c] = set.holes;
    expect([a.elevation, a.depth, a.xy]).toEqual([500, 100, [300000, 4600000]]);
    expect(a.path).toBeUndefined();
    const end = b.path![b.path!.length - 1];
    expect(end.depth).toBe(100);
    expect(end.east).toBeCloseTo(100 * Math.cos(Math.PI / 6));
    expect(end.north).toBeCloseTo(0);
    expect(end.down).toBeCloseTo(50);
    const bent = c.path![c.path!.length - 1];
    expect(bent.east).toBeCloseTo(0);
    expect(bent.north).toBeCloseTo(-100 * Math.SQRT1_2);
    expect(bent.down).toBeCloseTo(50 + 100 * Math.SQRT1_2);
    expect(set.properties[0].name).toBe('Descriptio');
    const names = [...set.properties, ...set.meta].map((p) => p.name);
    for (const gone of ['ORIG_FID', 'index', 'X1', 'Z2', 'dMD', 'BUFF_DIST', 'Borehole_W', 'Easting']) expect(names).not.toContain(gone);
  });

  it('drops reversed and zero-length intervals, counted, with no effect on the path or depth', () => {
    const bad = [core('B', 500, 400, 270, -10, 'sand'), core('B', 700, 700, 0, -20, 'sand'), core('C', 50, 50, 45, -10, 'clay')];
    const set = read([CORES, ...bad].join('\n'));
    expect(set.warnings).toEqual(['cores.csv: 3 intervals that do not end below their start; dropped']);
    expect(set.holes).toEqual(read(CORES).holes);
  });

  it('keeps a hole whose intervals are all dropped, placed but with nothing down it', () => {
    const set = read([CORES, core('D', 10, 10, 0, 0, 'clay')].join('\n'));
    const d = set.holes.find((h) => h.id === 'D')!;
    expect([d.depth, d.xy, d.values]).toEqual([0, [300000, 4600000], {}]);
  });
});

describe('empty intervals', () => {
  it('are dropped with one warning per table, given as thicknesses or depths', () => {
    const set = readHoleTables([
      { name: 'a.csv', text: 'hole,lat,lon,thickness,unit\nH,39,-88,10,a\nH,39,-88,0,b\nH,39,-88,-5,c\nH,39,-88,5,d' },
      { name: 'b.csv', text: 'hole,from,to,other\nH,0,5,a\nH,5,5,b' },
    ]);
    expect(set.warnings).toEqual([
      'a.csv: 2 intervals that do not end below their start; dropped',
      'b.csv: 1 intervals that do not end below their start; dropped',
    ]);
    expect(Array.from(set.holes[0].values.unit.to)).toEqual([10, 15]);
    expect(set.holes[0].depth).toBe(15);
  });
});
