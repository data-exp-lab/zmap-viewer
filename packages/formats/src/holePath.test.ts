import { describe, expect, it } from 'vitest';
import { detectColumns, readHoleTables, type HoleSchema, type HoleTable } from './holes.ts';
import { holeOffsetAt, holePolyline, pathFromDirections, type HoleOffset } from './holePath.ts';

const H = Math.SQRT1_2;

const expectOffset = (actual: HoleOffset, expected: HoleOffset) => actual.forEach((v, k) => expect(v).toBeCloseTo(expected[k], 9));

const csv = (name: string, ...lines: string[]): HoleTable => ({ name, text: lines.join('\n') });
const collars = csv('collars', 'hole,lat,lon', 'A,39,-88');
const read = (...tables: HoleTable[]) => readHoleTables(tables);
const holeA = (...tables: HoleTable[]) => read(collars, ...tables).holes[0];
const intervals = (...rows: string[]) => csv('intervals', 'hole,from,to,azimuth,inclination', ...rows);
const survey = (...rows: string[]) => csv('survey', 'hole,depth,azimuth,inclination', ...rows);

describe('pathFromDirections', () => {
  it('gives no path to a vertical hole, whatever its azimuth', () => {
    const down = [
      { from: 0, azimuth: 30, inclination: -90 },
      { from: 10, azimuth: 200, inclination: -90 },
    ];
    expect(pathFromDirections(down, 50)).toBeUndefined();
    expect(pathFromDirections([], 50)).toBeUndefined();
  });

  it('follows a 45 degree hole, east at azimuth 90 and north at 0', () => {
    const east = { path: pathFromDirections([{ from: 0, azimuth: 90, inclination: -45 }], 100) };
    expectOffset(holeOffsetAt(east, 100), [100 * H, 0, 100 * H]);
    expectOffset(holeOffsetAt(east, 10), [10 * H, 0, 10 * H]);
    expectOffset(holeOffsetAt(east, 300), [300 * H, 0, 300 * H]);
    const north = { path: pathFromDirections([{ from: 0, azimuth: 0, inclination: -30 }], 100) };
    expectOffset(holeOffsetAt(north, 100), [0, 100 * Math.cos(Math.PI / 6), 50]);
  });

  it('bends, carries the last direction on, and keeps only the bends in a polyline', () => {
    const hole = {
      path: pathFromDirections(
        [
          { from: 0, azimuth: 0, inclination: -90 },
          { from: 100, azimuth: 90, inclination: 0 },
          { from: 130, azimuth: 90, inclination: 0 },
        ],
        150,
      ),
    };
    expect(hole.path!.map((s) => s.depth)).toEqual([0, 100, 150]);
    expectOffset(holeOffsetAt(hole, 120), [20, 0, 100]);
    expectOffset(holeOffsetAt(hole, 200), [100, 0, 100]);
    const line = holePolyline(hole, 50, 200);
    expect(line).toHaveLength(3);
    expectOffset(line[0], [0, 0, 50]);
    expectOffset(line[1], [0, 0, 100]);
    expectOffset(line[2], [100, 0, 100]);
    expect(holePolyline(hole, 110, 200)).toHaveLength(2);
  });

  it('is straight down with no path', () => {
    expect(holeOffsetAt({}, 25)).toEqual([0, 0, 25]);
    expect(holePolyline({}, 5, 25)).toEqual([
      [0, 0, 5],
      [0, 0, 25],
    ]);
  });
});

describe('azimuth and inclination columns', () => {
  it('count only as a pair', () => {
    expect(detectColumns(['hole', 'azi', 'incl'])).toEqual({ hole: 0, azimuth: 1, inclination: 2 });
    expect(detectColumns(['hole', 'Azimuth (deg)', 'Inclination_degrees'])).toEqual({ hole: 0, azimuth: 1, inclination: 2 });
    expect(detectColumns(['hole', 'azimuth'])).toEqual({ hole: 0 });
    expect(detectColumns(['hole', 'inclination'])).toEqual({ hole: 0 });
  });

  it('leave a lone column as a property', () => {
    const set = read(csv('t', 'hole,lat,lon,depth,inclination', 'A,39,-88,0,-45', 'A,39,-88,10,-50'));
    expect(set.holes[0].path).toBeUndefined();
    expect(set.properties).toEqual([{ name: 'inclination', shape: 'samples', type: 'number' }]);
  });

  it('give a collar table one direction for the whole hole, and stay metadata', () => {
    const set = read(csv('collars', 'hole,lat,lon,td,azimuth,inclination', 'A,39,-88,100,90,-45', 'B,39,-88,100,90,-90', 'C,39,-88,100,,'));
    const [a, b, c] = set.holes;
    expectOffset(holeOffsetAt(a, 100), [100 * H, 0, 100 * H]);
    expect([b.path, c.path]).toEqual([undefined, undefined]);
    expect(a.meta).toEqual({ azimuth: 90, inclination: -45 });
    expect(set.warnings).toEqual([]);
  });

  it('apply each interval over its length, keeping it across gaps and rows missing an angle', () => {
    const hole = holeA(intervals('A,30,40,0,-90', 'A,0,10,90,0', 'A,10,20,,-30', 'A,50,60,0,0'));
    expectOffset(holeOffsetAt(hole, 30), [30, 0, 0]);
    expectOffset(holeOffsetAt(hole, 50), [30, 0, 20]);
    expectOffset(holeOffsetAt(hole, 60), [30, 10, 20]);
    expect(Object.keys(hole.values)).toEqual(['azimuth', 'inclination']);
  });

  it('are vertical above the first direction only where rows there miss one', () => {
    expectOffset(holeOffsetAt(holeA(intervals('A,0,10,,', 'A,10,20,90,0')), 20), [10, 0, 10]);
    expectOffset(holeOffsetAt(holeA(intervals('A,10,20,90,0')), 20), [20, 0, 0]);
  });

  it('take the first of overlapping intervals, with a warning when they differ', () => {
    const set = read(collars, intervals('A,0,20,90,0', 'A,10,30,0,0'));
    expectOffset(holeOffsetAt(set.holes[0], 30), [20, 10, 0]);
    expect(set.warnings).toEqual(['1 holes have overlapping intervals with different directions; the first is used']);
    expect(read(collars, intervals('A,0,20,90,0', 'A,10,30,90,0')).warnings).toEqual([]);
  });

  it('add up thicknesses', () => {
    const hole = holeA(csv('layers', 'hole,thickness,azimuth,inclination', 'A,10,0,-90', 'A,10,90,0'));
    expectOffset(holeOffsetAt(hole, 20), [10, 0, 10]);
  });

  it('apply survey rows from their depth, and the first above it', () => {
    const hole = holeA(survey('A,20,0,0', 'A,10,90,0', 'A,30,,', 'A,40,0,-90'));
    expectOffset(holeOffsetAt(hole, 20), [20, 0, 0]);
    expectOffset(holeOffsetAt(hole, 40), [20, 20, 0]);
    expectOffset(holeOffsetAt(hole, 50), [20, 20, 10]);
  });

  it('prefer a survey, then intervals, then the collar, whatever the table order', () => {
    const collar = csv('collars', 'hole,lat,lon,azimuth,inclination', 'A,39,-88,0,0');
    const layers = intervals('A,0,10,180,0');
    const stations = survey('A,0,90,0');
    const at = (...tables: HoleTable[]) => holeOffsetAt(read(...tables).holes[0], 10);
    expectOffset(at(collar, layers, stations), [10, 0, 0]);
    expectOffset(at(stations, layers, collar), [10, 0, 0]);
    expectOffset(at(collar, layers), [0, -10, 0]);
    expectOffset(at(layers, collar), [0, -10, 0]);
    expectOffset(at(collar, survey('A,0,,')), [0, 10, 0]);
  });

  it('warn of upward and impossible inclinations', () => {
    const set = read(collars, survey('A,0,90,30', 'A,10,90,45', 'A,20,90,120'));
    expect(set.warnings).toEqual(['1 rows have inclinations beyond 90 degrees; ignored', '2 rows have upward inclinations']);
    expectOffset(holeOffsetAt(set.holes[0], 10), [10 * Math.cos(Math.PI / 6), 0, -5]);
  });

  it("read a schema's vertical inclination as straight down, with metres", () => {
    const schema: HoleSchema = { id: 's', title: 's', columns: {}, unit: 'm', verticalInclination: 0, recognize: [] };
    const set = readHoleTables([collars, intervals('A,0,10,0,0', 'A,10,20,90,-45')], { schema });
    const [hole] = set.holes;
    expectOffset(holeOffsetAt(hole, 10 / 0.3048), [0, 0, 10 / 0.3048]);
    expectOffset(holeOffsetAt(hole, 20 / 0.3048), [(10 * H) / 0.3048, 0, (10 + 10 * H) / 0.3048]);
    expect(set.warnings).toEqual([]);
    const vertical = readHoleTables([csv('c', 'hole,lat,lon,azimuth,inclination', 'A,39,-88,45,0')], { schema });
    expect(vertical.holes[0].path).toBeUndefined();
  });
});
