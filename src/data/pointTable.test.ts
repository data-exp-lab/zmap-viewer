import { describe, expect, it } from 'vitest';
import { readDelimited } from '@data-exp-lab/tables';
import { itemRecord } from './dataTypes';
import { checkPointTableOptions, pointsFromTable, pointTableType } from './pointTable';

const CSV = ['sample_id,easting,northing,elevation,Au_ppb,lith', 'S1,1000,2000,-100,5,Shale', 'S2,1010,2010,-110,,Sand', 'S3,,2020,-120,7,Shale', 'S4,1030,2030,-130,9,'].join('\n');

const fakeTransform = {
  lonLatToSceneBatch(xs: Float64Array, ys: Float64Array) {
    for (let k = 0; k < xs.length; k++) [xs[k], ys[k]] = [xs[k] * 1000, ys[k] * 1000];
  },
};

const sceneCrs = async () => 'EPSG:26916';

describe('pointsFromTable', () => {
  it('finds coordinates by name, leaves out rows without a position, and keeps the rest as channels', () => {
    const table = readDelimited(CSV);
    const { points, rowOf, warnings } = pointsFromTable(table, {}, null);
    expect(Array.from(rowOf)).toEqual([0, 1, 3]);
    expect(warnings).toEqual(['1 of 4 rows have no position and are left out']);
    expect(points.origin).toEqual([1013, 2013, 0]);
    expect(Array.from(points.positions)).toEqual([-13, -13, -100, -3, -3, -110, 17, 17, -130]);
    expect(Array.from(points.elevations)).toEqual([-100, -110, -130]);
    expect(points.channels?.map((c) => c.name)).toEqual(['Au_ppb', 'lith']);
    const lith = points.channels![1];
    expect(lith.type === 'category' && Array.from(lith.codes)).toEqual([0, 1, -1]);
  });

  it('takes columns and the unit from options, and longitude and latitude through the transform', () => {
    const table = readDelimited('a,b,depthish,lon,lat\n1,2,10,-88.1,40.2\n');
    const m = pointsFromTable(table, { x: 'a', y: 'b', z: 'depthish', unit: 'm' }, null);
    expect(m.points.elevations[0]).toBeCloseTo(32.808, 3);
    expect(m.points.channels?.map((c) => c.name)).toEqual([]);
    const ll = pointsFromTable(table, { z: 'depthish' }, fakeTransform);
    expect(ll.points.origin).toEqual([-88100, 40200, 0]);
    expect(() => pointsFromTable(table, { z: 'depthish' }, null)).toThrow('coordinate system');
  });

  it('says what is missing', () => {
    expect(() => pointsFromTable(readDelimited('p,q\n1,2\n'), {}, null)).toThrow('no coordinate columns');
    expect(() => pointsFromTable(readDelimited('x,y\n1,2\n'), {}, null)).toThrow('no elevation column');
    expect(() => pointsFromTable(readDelimited('x,y,z\n1,2,3\n'), { z: 'w' }, null)).toThrow('no column "w"');
    expect(() => pointsFromTable(readDelimited('x,y,z\n1,2,a\n'), {}, null)).toThrow('not numbers');
  });
});

describe('checkPointTableOptions', () => {
  it('accepts known options and refuses the rest', () => {
    expect(checkPointTableOptions({ x: 'e', unit: 'm', delimiter: ';' })).toEqual({ x: 'e', unit: 'm', delimiter: ';' });
    expect(() => checkPointTableOptions({ file: '/etc/passwd' })).toThrow('unknown option');
    expect(() => checkPointTableOptions({ unit: 'km' })).toThrow('unit');
    expect(() => checkPointTableOptions({ x: 3 })).toThrow('column name');
    expect(() => checkPointTableOptions({ delimiter: '::' })).toThrow('one character');
  });
});

describe('pointTableType', () => {
  it('reads one file through the context, and gives records and masks by drawn point', async () => {
    const asked: string[] = [];
    const opened = await pointTableType.open(['points/s.csv'], {}, {
      read: async (path) => {
        asked.push(path);
        return new Response(CSV);
      },
      transform: null,
      sceneCrs,
    });
    expect(asked).toEqual(['points/s.csv']);
    expect(opened.data.kind).toBe('points');
    expect(opened.table.rows).toBe(4);
    expect(itemRecord(opened, 2)).toMatchObject({ sample_id: 'S4', Au_ppb: 9, lith: null });
    expect(itemRecord(opened, 3)).toBeNull();
    const mask = opened.mask({ kind: 'box', xmin: 995, ymin: 1995, xmax: 1015, ymax: 2015 });
    expect(Array.from(mask)).toEqual([1, 1, 0]);
  });

  it('reports a failed read', async () => {
    const ctx = { read: async () => new Response('', { status: 404 }), transform: null, sceneCrs };
    await expect(pointTableType.open(['missing.csv'], {}, ctx)).rejects.toThrow('HTTP 404');
    await expect(pointTableType.open(['a.csv', 'b.csv'], {}, ctx)).rejects.toThrow('one file');
  });
});

describe('pointTableType.extent', () => {
  const context = (asked: string[]) => ({
    read: async (path: string) => {
      asked.push(path);
      return new Response('x,y,z\n10,20,-5\n30,,9\n40,60,100\n');
    },
    transform: null,
    sceneCrs,
  });

  it('bounds the rows with a position, and leaves the table for open so the file is read once', async () => {
    const asked: string[] = [];
    const ctx = context(asked);
    expect(await pointTableType.extent!(['s.csv'], { unit: 'm' }, ctx)).toEqual([10, 40, 20, 60, expect.closeTo(-16.404, 3), expect.closeTo(328.084, 3)]);
    const opened = await pointTableType.open(['s.csv'], { unit: 'm' }, ctx);
    expect(opened.table.rows).toBe(3);
    expect(asked).toEqual(['s.csv']);
  });

  it('checks its options and files', async () => {
    await expect(pointTableType.extent!(['a', 'b'], {}, context([]))).rejects.toThrow('one file');
    await expect(pointTableType.extent!(['a'], { file: 'x' }, context([]))).rejects.toThrow('unknown option');
  });
});
