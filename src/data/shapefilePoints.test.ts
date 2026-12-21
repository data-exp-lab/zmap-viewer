import { describe, expect, it } from 'vitest';
import { itemRecord, type DataReadContext } from './dataTypes';
import { checkShapefilePointOptions, shapefilePointsType } from './shapefilePoints';

type Xyz = [number, number, number] | null;

/** A point shapefile of type 1 or 11; null is a null shape. */
function shp(points: Xyz[], type: 1 | 11 = 11): Uint8Array {
  const sizes = points.map((p) => (p === null ? 4 : type === 11 ? 36 : 20));
  const length = 100 + sizes.reduce((n, s) => n + 8 + s, 0);
  const out = new Uint8Array(length);
  const view = new DataView(out.buffer);
  view.setInt32(0, 9994);
  view.setInt32(24, length / 2);
  view.setInt32(28, 1000, true);
  view.setInt32(32, type, true);
  const shapes = points.filter((p) => p !== null);
  const span = (axis: number) => (shapes.length ? [Math.min(...shapes.map((p) => p[axis])), Math.max(...shapes.map((p) => p[axis]))] : [0, 0]);
  const [x, y, z] = [span(0), span(1), type === 11 ? span(2) : [0, 0]];
  [x[0], y[0], x[1], y[1], z[0], z[1]].forEach((v, i) => view.setFloat64(36 + 8 * i, v, true));
  let at = 100;
  points.forEach((p, i) => {
    view.setInt32(at, i + 1);
    view.setInt32(at + 4, sizes[i] / 2);
    if (p) {
      view.setInt32(at + 8, type, true);
      view.setFloat64(at + 12, p[0], true);
      view.setFloat64(at + 20, p[1], true);
      if (type === 11) view.setFloat64(at + 28, p[2], true);
    }
    at += 8 + sizes[i];
  });
  return out;
}

type Field = [name: string, type: 'C' | 'N' | 'D', length: number];

function dbf(fields: Field[], rows: string[][], deleted: number[] = []): Uint8Array {
  const headerLength = 33 + 32 * fields.length;
  const recordLength = 1 + fields.reduce((n, f) => n + f[2], 0);
  const out = new Uint8Array(headerLength + recordLength * rows.length).fill(0x20);
  out.fill(0, 0, headerLength);
  const view = new DataView(out.buffer);
  out[0] = 3;
  view.setUint32(4, rows.length, true);
  view.setUint16(8, headerLength, true);
  view.setUint16(10, recordLength, true);
  const put = (text: string, at: number) => out.set(new TextEncoder().encode(text), at);
  fields.forEach(([name, type, length], k) => {
    put(name, 32 + 32 * k);
    put(type, 43 + 32 * k);
    out[48 + 32 * k] = length;
  });
  out[headerLength - 1] = 0x0d;
  rows.forEach((row, i) => {
    let at = headerLength + recordLength * i;
    if (deleted.includes(i)) out[at] = 0x2a;
    at++;
    row.forEach((cell, k) => {
      put(cell, at);
      at += fields[k][2];
    });
  });
  return out;
}

// Invented points at state-plane magnitudes (US feet).
const POINTS: Xyz[] = [
  [1_000_000.25, 2_000_000.5, -100],
  [1_000_010.75, 2_000_020.5, -200],
  null,
  [1_000_030.25, 2_000_040.5, -1000],
];
const FIELDS: Field[] = [
  ['NAME', 'C', 8],
  ['DEPTH', 'N', 10],
  ['TOP', 'N', 10],
  ['DATE', 'D', 8],
];
const ROWS = [
  ['a', '100', '-90', '20240229'],
  ['b', '-1000', '-190', ''],
  ['c', '5', '-5', ''],
  ['', '300', '', ''],
];

const LCC = '+proj=lcc +lat_0=33 +lon_0=-89 +lat_1=34 +lat_2=42 +x_0=300000 +y_0=0 +datum=NAD83 +units=us-ft +no_defs';
const PRJ =
  'PROJCS["Invented_LCC",GEOGCS["GCS_North_American_1983",DATUM["D_North_American_1983",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],' +
  'PROJECTION["Lambert_Conformal_Conic"],PARAMETER["False_Easting",984250.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",-89.0],PARAMETER["Standard_Parallel_1",34.0],' +
  'PARAMETER["Standard_Parallel_2",42.0],PARAMETER["Latitude_Of_Origin",33.0],UNIT["Foot_US",0.3048006096012192]]';

function context(files: Record<string, Uint8Array | string>, scene = LCC): DataReadContext & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    read: async (path) => {
      asked.push(path);
      const body = files[path];
      return body === undefined ? new Response('', { status: 404 }) : new Response(typeof body === 'string' ? body : body.slice());
    },
    transform: null,
    sceneCrs: async () => scene,
  };
}

const FILES = { 'p/w.shp': shp(POINTS), 'p/w.dbf': dbf(FIELDS, ROWS) };
const LISTED = ['p/w.dbf', 'p/w.shp'];

async function open(options: Record<string, unknown> = {}, files: Record<string, Uint8Array | string> = FILES, listed = Object.keys(files)) {
  const opened = await shapefilePointsType.open(listed, options, context(files));
  if (opened.data.kind !== 'points') throw new Error('not points');
  return { ...opened, points: opened.data.points };
}

describe('shapefilePointsType.open', () => {
  it('keeps positions precise, and gives every attribute as a channel', async () => {
    const { points, rowOf, table, warnings, mask, ...opened } = await open({}, FILES, LISTED);
    const x = Array.from(rowOf, (_, k) => points.positions[3 * k] + points.origin[0]);
    const y = Array.from(rowOf, (_, k) => points.positions[3 * k + 1] + points.origin[1]);
    expect(x).toEqual([1_000_000.25, 1_000_010.75, 1_000_030.25]);
    expect(y).toEqual([2_000_000.5, 2_000_020.5, 2_000_040.5]);
    expect(Array.from(points.elevations)).toEqual([-100, -200, -1000]);
    expect(Array.from(rowOf)).toEqual([0, 1, 3]);
    expect(points.channels?.map((c) => [c.name, c.type])).toEqual([
      ['NAME', 'category'],
      ['DEPTH', 'number'],
      ['TOP', 'number'],
      ['DATE', 'category'],
    ]);
    expect(table.rows).toBe(4);
    expect(table.columns.map((c) => c.name)).toEqual(['x', 'y', 'z', 'NAME', 'DEPTH', 'TOP', 'DATE']);
    expect(itemRecord({ ...opened, data: { kind: 'points', points }, table, rowOf, warnings, mask }, 2)).toMatchObject({ x: 1_000_030.25, z: -1000, NAME: null, DEPTH: 300 });
    expect(warnings).toEqual(['1 of 4 rows are not drawn: 1 with no shape']);
    expect(Array.from(mask({ kind: 'box', xmin: 1_000_005, ymin: 2_000_000, xmax: 1_000_015, ymax: 2_000_030 }))).toEqual([0, 1, 0]);
  });

  it('empties missing values and holds back rows empty in a required column', async () => {
    const { rowOf, table, points, warnings } = await open({ missing: { DEPTH: [-1000] }, require: ['DEPTH', 'NAME'] });
    expect(Array.from(rowOf)).toEqual([0]);
    expect(table.rows).toBe(4);
    const depth = table.columns.find((c) => c.name === 'DEPTH')!;
    expect(depth.type === 'number' && depth.values[1]).toBeNaN();
    expect(points.channels?.[1]).toMatchObject({ name: 'DEPTH', values: Float64Array.of(100) });
    expect(warnings).toEqual(['3 of 4 rows are not drawn: 1 with no shape, 2 empty in a required column (DEPTH, NAME)']);
  });

  it('takes elevation from a column, and metres', async () => {
    const { points, rowOf, warnings } = await open({ z: 'TOP', unit: 'm' });
    expect(Array.from(rowOf)).toEqual([0, 1]);
    expect(points.elevations[0]).toBeCloseTo(-90 / 0.3048, 3);
    expect(warnings).toEqual(['2 of 4 rows are not drawn: 1 with no shape, 1 with no elevation']);
    expect((await open({ unit: 'm' })).points.elevations[1]).toBeCloseTo(-200 / 0.3048, 3);
  });

  it('needs a z column for points without z', async () => {
    const files = { 'p/w.shp': shp(POINTS, 1), 'p/w.dbf': FILES['p/w.dbf'] };
    await expect(open({}, files)).rejects.toThrow('no z');
    const { rowOf, table } = await open({ z: 'TOP' }, files);
    expect(Array.from(rowOf)).toEqual([0, 1]);
    expect(table.columns.map((c) => c.name).slice(0, 3)).toEqual(['x', 'y', 'NAME']);
  });

  it('reads a .shp with no .dbf', async () => {
    const { points, table } = await open({}, { 'p/w.shp': FILES['p/w.shp'] });
    expect(points.channels).toEqual([]);
    expect(table.columns.map((c) => c.name)).toEqual(['x', 'y', 'z']);
    await expect(open({ require: ['DEPTH'] }, { 'p/w.shp': FILES['p/w.shp'] })).rejects.toThrow('no .dbf');
  });

  it('leaves out deleted records, and keeps an attribute named like a coordinate', async () => {
    const files = { 'p/w.shp': shp([[1, 2, 3], [4, 5, 6]]), 'p/w.dbf': dbf([['X', 'N', 4]], [['7'], ['8']], [0]) };
    const { points, table } = await open({}, files);
    expect(Array.from(points.elevations)).toEqual([6]);
    expect(table.columns.map((c) => c.name)).toEqual(['shape_x', 'y', 'z', 'X']);
  });

  it('refuses a .dbf of another size, and columns it cannot use', async () => {
    await expect(open({}, { 'p/w.shp': shp([[1, 2, 3]]), 'p/w.dbf': FILES['p/w.dbf'] })).rejects.toThrow('4 records');
    await expect(open({ z: 'NOPE' })).rejects.toThrow('no column "NOPE"');
    await expect(open({ z: 'NAME' })).rejects.toThrow('not numbers');
    await expect(open({ missing: { NAME: [1] } })).rejects.toThrow('not numbers');
    await expect(open({ require: ['NOPE'] })).rejects.toThrow('no column "NOPE"');
  });

  it('accepts a matching .prj and no .prj, and refuses another CRS by name', async () => {
    const files = { ...FILES, 'p/w.prj': PRJ };
    expect((await open({}, files)).rowOf.length).toBe(3);
    expect((await open({}, FILES)).rowOf.length).toBe(3);
    await expect(shapefilePointsType.open(Object.keys(files), {}, context(files, '+proj=utm +zone=16 +datum=NAD83 +title=EPSG:26916'))).rejects.toThrow(
      /in Invented_LCC and the scene in EPSG:26916/,
    );
  });

  it('refuses bad files', async () => {
    const ctx = context(FILES);
    await expect(shapefilePointsType.open(['p/w.shp', 'p/other.dbf'], {}, ctx)).rejects.toThrow('one base name');
    await expect(shapefilePointsType.open(['p/w.dbf'], {}, ctx)).rejects.toThrow('no .shp');
    await expect(shapefilePointsType.open(['p/w.shp', 'p/w.csv'], {}, ctx)).rejects.toThrow('not a .shp');
    await expect(shapefilePointsType.open(['p/w.shp', 'p/w.SHP'], {}, ctx)).rejects.toThrow('more than one .shp');
    await expect(shapefilePointsType.open(['p/w.shp', 'p/w.cpg'], {}, ctx)).resolves.toBeDefined();
    await expect(shapefilePointsType.open(['gone.shp'], {}, ctx)).rejects.toThrow('HTTP 404');
  });
});

describe('shapefilePointsType.extent', () => {
  it('comes from the .shp header', async () => {
    const ctx = context(FILES);
    expect(await shapefilePointsType.extent!(LISTED, {}, ctx)).toEqual([1_000_000.25, 1_000_030.25, 2_000_000.5, 2_000_040.5, -1000, -100]);
    expect(ctx.asked).toEqual(['p/w.shp']);
    expect(await shapefilePointsType.extent!(LISTED, { unit: 'm' }, ctx)).toEqual(expect.arrayContaining([expect.closeTo(-1000 / 0.3048, 3)]));
  });

  it('bounds the drawn points when options change which those are, reading once', async () => {
    const ctx = context(FILES);
    const options = { missing: { DEPTH: [-1000] }, require: ['DEPTH'] };
    expect(await shapefilePointsType.extent!(LISTED, options, ctx)).toEqual([1_000_000.25, 1_000_030.25, 2_000_000.5, 2_000_040.5, -1000, -100]);
    await shapefilePointsType.open(LISTED, options, ctx);
    expect(ctx.asked).toEqual(['p/w.shp', 'p/w.dbf']);
    expect(await shapefilePointsType.extent!(LISTED, { z: 'TOP' }, context(FILES))).toEqual([1_000_000.25, 1_000_010.75, 2_000_000.5, 2_000_020.5, -190, -90]);
  });

  it('checks the CRS, and needs z', async () => {
    const files = { ...FILES, 'p/w.prj': PRJ };
    await expect(shapefilePointsType.extent!(Object.keys(files), {}, context(files, 'EPSG:4326'))).rejects.toThrow('not reprojected');
    await expect(shapefilePointsType.extent!(['p/w.shp'], {}, context({ 'p/w.shp': shp(POINTS, 1) }))).rejects.toThrow('z option');
  });
});

describe('checkShapefilePointOptions', () => {
  it('accepts known options and refuses the rest', () => {
    const good = { unit: 'm', z: 'TOP', missing: { DEPTH: [-1000, 0] }, require: ['DEPTH'] };
    expect(checkShapefilePointOptions(good)).toEqual(good);
    expect(() => checkShapefilePointOptions({ file: '/etc/passwd' })).toThrow('unknown option');
    expect(() => checkShapefilePointOptions({ unit: 'km' })).toThrow('unit');
    expect(() => checkShapefilePointOptions({ z: 3 })).toThrow('column name');
    for (const missing of [[-1000], null, 'DEPTH', { DEPTH: -1000 }, { DEPTH: ['-1000'] }]) {
      expect(() => checkShapefilePointOptions({ missing })).toThrow('missing');
    }
    for (const require of ['DEPTH', [1], ['']]) expect(() => checkShapefilePointOptions({ require })).toThrow('require');
  });
});
