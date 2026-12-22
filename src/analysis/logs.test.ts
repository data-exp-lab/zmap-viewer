import { describe, expect, it } from 'vitest';
import { readHoleTables } from '@data-exp-lab/formats';
import { DEFAULT_LOGS, type LogSettings } from '../model/document';
import { layoutLogs, logRows, sortValue, type LogHole } from './logs';

const set = readHoleTables([
  {
    name: 'collars.csv',
    text: 'hole,lat,lon,elev,year\nA,39.1,-88.4,600,2001\nB,39.2,-88.3,640,1990\nC,39.3,-88.2,,2010\n',
  },
  {
    name: 'units.csv',
    text: 'hole,from,to,unit\nA,0,50,Drift\nA,50,90,Shale\nA,90,200,Sand\nB,0,80,Drift\nB,80,300,Sand\nC,0,30,Drift\nC,30,60,Shale\n',
  },
  { name: 'gr.csv', text: 'hole,depth,gr\nA,10,40\nA,20,NaN\nA,60,110\nB,5,70\n' },
]);
const holes: LogHole[] = set.holes.map((hole) => ({ id: `s:${hole.id}`, hole, set }));
const settings = (patch: Partial<LogSettings>): LogSettings => ({ ...DEFAULT_LOGS, ...patch });

describe('layoutLogs', () => {
  it('keeps the given order on the depth datum', () => {
    const l = layoutLogs(holes, settings({}));
    expect(l.columns.map((c) => [c.id, c.offset])).toEqual([['s:A', 0], ['s:B', 0], ['s:C', 0]]);
    expect(l.axis).toBe('depth');
  });

  it('sorts by metadata, either way, with missing values last', () => {
    expect(layoutLogs(holes, settings({ sortBy: 'meta:year' })).columns.map((c) => c.hole.id)).toEqual(['B', 'A', 'C']);
    expect(layoutLogs(holes, settings({ sortBy: 'meta:year', descending: true })).columns.map((c) => c.hole.id)).toEqual(['C', 'A', 'B']);
    expect(layoutLogs(holes, settings({ sortBy: 'top:unit=Shale' })).columns.map((c) => c.hole.id)).toEqual(['C', 'A', 'B']);
    expect(sortValue(set.holes[1], 'top:unit=Shale')).toBeUndefined();
  });

  it('hangs holes from their collars on the elevation datum, from the tables or the DEM', () => {
    const l = layoutLogs(holes, settings({ datum: 'elevation' }));
    expect(l.columns.map((c) => [c.hole.id, c.offset])).toEqual([['A', 600], ['B', 640]]);
    expect(l.omitted).toEqual([{ id: 's:C', reason: 'no collar elevation' }]);
    const ground = new Map([[set.holes[0], 612], [set.holes[2], 590]]);
    const dem = layoutLogs(holes, settings({ datum: 'elevation', collar: 'dem' }), ground);
    // B has no DEM value: its table's collar stands in.
    expect(dem.columns.map((c) => [c.hole.id, c.offset])).toEqual([['A', 612], ['B', 640], ['C', 590]]);
    expect(dem.title).toContain('DEM');
  });

  it('flattens on a top, leaving out holes without it', () => {
    const l = layoutLogs(holes, settings({ datum: 'flatten', flattenOn: 'unit=Shale' }));
    expect(l.columns.map((c) => [c.hole.id, c.offset])).toEqual([['A', 50], ['C', 30]]);
    expect(l.omitted).toEqual([{ id: 's:B', reason: 'no Shale' }]);
  });
});

describe('logRows', () => {
  it('places intervals and samples on the axis, skipping missing values', () => {
    const l = layoutLogs(holes.slice(0, 1), settings({ datum: 'elevation' }));
    const rows = logRows(l, 'unit', 'gr');
    expect(rows.intervals[1]).toEqual({ hole: 's:A', top: 550, base: 510, value: 'Shale' });
    expect(rows.samples).toEqual([
      { hole: 's:A', y: 590, value: 40 },
      { hole: 's:A', y: 540, value: 110 },
    ]);
  });
});

describe('an angled hole in the logs', () => {
  // 45 degrees to 100 ft, then straight down.
  const angled = readHoleTables([
    { name: 'c.csv', text: 'hole,lat,lon,elev\nD,39,-88,600\n' },
    { name: 's.csv', text: 'hole,depth,azimuth,inclination\nD,0,90,-45\nD,100,90,-90\n' },
    { name: 'u.csv', text: 'hole,from,to,unit\nD,0,40,Drift\nD,40,200,Shale\n' },
  ]);
  const hole: LogHole[] = angled.holes.map((h) => ({ id: h.id, hole: h, set: angled }));
  const drop = 100 * Math.SQRT1_2;

  it('places intervals at their true elevations, and keeps measured depth otherwise', () => {
    const elevation = logRows(layoutLogs(hole, settings({ datum: 'elevation' })), 'unit', null).intervals;
    expect(elevation[0].base).toBeCloseTo(600 - 40 * Math.SQRT1_2);
    // Across the bend, between the elevations of its two ends.
    expect(elevation[1].top).toBeCloseTo(600 - 40 * Math.SQRT1_2);
    expect(elevation[1].base).toBeCloseTo(600 - drop - 100);
    expect(logRows(layoutLogs(hole, settings({})), 'unit', null).intervals[1]).toMatchObject({ top: 40, base: 200 });
    const flat = logRows(layoutLogs(hole, settings({ datum: 'flatten', flattenOn: 'unit=Shale' })), 'unit', null).intervals;
    expect(flat[1]).toMatchObject({ top: 0, base: 160 });
  });
});

