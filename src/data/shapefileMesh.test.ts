import { describe, expect, it } from 'vitest';
import { meshBounds } from '@data-exp-lab/layers';
import { dbfBytes, multipatchShp, type Part, type Xyz } from './__fixtures__/shapefileBytes';
import { itemRecord, type DataReadContext } from './dataTypes';
import { PALETTE } from './palette';
import { checkShapefileMeshOptions, MAX_SHP_BYTES, shapefileMeshType } from './shapefileMesh';

const X = 1_000_000;
const Y = 2_000_000;

/** One triangle, `dx` east of the others' corner, at elevation `z`. */
const triangle = (dx: number, z: number): Part[] => [
  {
    type: 6,
    points: [
      [X + dx, Y, z],
      [X + dx + 10, Y, z],
      [X + dx, Y + 20, z - 5],
    ],
  },
];
const ring: Part = {
  type: 2,
  points: [
    [X, Y, 0],
    [X + 1, Y, 0],
    [X, Y + 1, 0],
    [X, Y, 0],
  ] as Xyz[],
};

const RECORDS = [triangle(0, -100), triangle(100, -200), [...triangle(200, -300), ring], null, triangle(300, -400)];
const ROWS = [
  ['Alpha', '1'],
  ['Beta', '2'],
  ['Alpha', '2'],
  ['Gamma', '3'],
  ['Gone', '9'],
];
const SHP = multipatchShp(RECORDS);
const FILES: Record<string, Uint8Array | string> = {
  'm/f.shp': SHP,
  'm/f.dbf': dbfBytes(
    [
      ['NAME', 'C', 8],
      ['AGE', 'N', 4],
    ],
    ROWS,
    [4],
  ),
};
const LISTED = Object.keys(FILES);

const LCC = '+proj=lcc +lat_0=33 +lon_0=-89 +lat_1=34 +lat_2=42 +x_0=300000 +y_0=0 +datum=NAD83 +units=us-ft +no_defs';

type Context = DataReadContext & { asked: string[] };

function context(files: Record<string, Uint8Array | string> = FILES, asked: string[] = [], scope: object = {}): Context {
  return {
    asked,
    scope,
    read: async (path) => {
      asked.push(path);
      const body = files[path];
      return body === undefined ? new Response(null, { status: 404 }) : new Response(typeof body === 'string' ? body : body.slice());
    },
    transform: null,
    sceneCrs: async () => LCC,
  };
}

async function open(options: Record<string, unknown> = {}, ctx: DataReadContext = context(), listed = LISTED) {
  const opened = await shapefileMeshType.open(listed, options, ctx);
  if (opened.data.kind !== 'mesh') throw new Error('not a mesh');
  return { ...opened, features: opened.data.features };
}

describe('shapefileMeshType.open', () => {
  it('gives a layer of every feature, with records and warnings', async () => {
    const opened = await open();
    expect(opened.features.map((f) => f.row)).toEqual([0, 1, 2]);
    expect(Array.from(opened.rowOf)).toEqual([0, 1, 2]);
    // The deleted record has no row; the null shape has one and no triangles.
    expect(opened.table.rows).toBe(4);
    expect(itemRecord(opened, 2)).toEqual({ NAME: 'Alpha', AGE: 2 });
    expect(meshBounds(opened.features[1].mesh)).toEqual([X + 100, X + 110, Y, Y + 20, -205, -200]);
    expect(opened.warnings).toEqual([
      '1 of 4 features have no triangles and are not drawn',
      '1 ring parts in the file are skipped: only triangle strips, fans and lists are drawn',
    ]);
  });

  it('makes three layers from one file with a single fetch', async () => {
    const asked: string[] = [];
    const scope = {};
    const contexts = [0, 1, 2].map(() => context(FILES, asked, scope));
    const names = ['Alpha', 'Beta', 'Gamma'];
    for (const ctx of contexts) shapefileMeshType.prepare!(LISTED, {}, ctx);
    const layers = [await open({ where: { NAME: names[0] } }, contexts[0])];
    // Later ones use the copy kept for them.
    layers.push(...(await Promise.all([1, 2].map((i) => open({ where: { NAME: names[i] } }, contexts[i])))));
    expect(layers.map((l) => l.features.length)).toEqual([2, 1, 0]);
    expect(asked).toEqual(['m/f.shp', 'm/f.dbf']);

    // With every layer opened the copy is gone, and a new one reads again.
    await open({}, context(FILES, asked, scope));
    expect(asked).toEqual(['m/f.shp', 'm/f.dbf', 'm/f.shp', 'm/f.dbf']);
  });

  it('selects by text, numbers and lists, keeping only the categories present', async () => {
    const beta = await open({ where: { NAME: 'Beta' } });
    expect(beta.table.rows).toBe(1);
    expect(beta.table.columns[0]).toMatchObject({ type: 'category', categories: ['Beta'] });
    expect(itemRecord(beta, 0)).toEqual({ NAME: 'Beta', AGE: 2 });

    const aged = await open({ where: { AGE: 2 } });
    expect([0, 1].map((i) => itemRecord(aged, i)?.NAME)).toEqual(['Beta', 'Alpha']);
    expect((await open({ where: { NAME: ['Beta', 'Gamma'] } })).table.rows).toBe(2);
    expect((await open({ where: { AGE: [1, 3] } })).features).toHaveLength(1);
    expect((await open({ where: { NAME: 'Alpha', AGE: 2 } })).features[0].mesh.origin[0]).toBe(X + 205);
  });

  it('names the column when it is unknown or matches nothing', async () => {
    await expect(open({ where: { NOPE: 1 } })).rejects.toThrow('no column "NOPE"');
    await expect(open({ where: { NAME: 'Delta', AGE: 2 } })).rejects.toThrow('no feature matches on column "NAME"');
    await expect(open({ where: { AGE: '2' } })).rejects.toThrow('"AGE"');
    await expect(open({ where: { NAME: 'Beta', AGE: 1 } })).rejects.toThrow('"NAME", "AGE"');
    await expect(open({ colorBy: 'NOPE' })).rejects.toThrow('no column "NOPE"');
    await expect(open({ where: { NAME: 'Beta' } }, context(), ['m/f.shp'])).rejects.toThrow('no .dbf');
  });

  it('reads a .shp with no .dbf', async () => {
    const opened = await open({}, context(), ['m/f.shp']);
    expect(opened.features).toHaveLength(4);
    expect(opened.table).toEqual({ rows: 5, columns: [] });
  });

  it('masks features by the centre of their box', async () => {
    const { mask } = await open();
    expect(Array.from(mask({ kind: 'box', xmin: X + 104, ymin: Y + 9, xmax: X + 206, ymax: Y + 11 }))).toEqual([0, 1, 1]);
    expect(Array.from(mask({ kind: 'box', xmin: X, ymin: Y, xmax: X + 4, ymax: Y + 20 }))).toEqual([0, 0, 0]);
  });

  it('converts z from metres, in that layer only', async () => {
    const scope = {};
    const contexts = [context(FILES, [], scope), context(FILES, [], scope)];
    for (const ctx of contexts) shapefileMeshType.prepare!(LISTED, {}, ctx);
    const meters = await open({ unit: 'm' }, contexts[0]);
    const feet = await open({}, contexts[1]);
    const [, , , , zmin, zmax] = meshBounds(meters.features[0].mesh);
    expect(zmin).toBeCloseTo(-105 / 0.3048, 3);
    expect(zmax).toBeCloseTo(-100 / 0.3048, 3);
    expect(meshBounds(feet.features[0].mesh).slice(4)).toEqual([-105, -100]);
  });

  it('refuses a .prj in another CRS', async () => {
    const files = { ...FILES, 'm/f.prj': '+proj=utm +zone=16 +datum=NAD83 +title=EPSG:26916' };
    await expect(open({}, context(files), Object.keys(files))).rejects.toThrow('not reprojected');
    await expect(shapefileMeshType.extent!(Object.keys(files), {}, context(files))).rejects.toThrow('not reprojected');
    const same = { ...FILES, 'm/f.prj': LCC };
    expect((await open({}, context(same), Object.keys(same))).features).toHaveLength(3);
  });
});

/** A `.shp` whose body records how much of it was asked for. */
function large(headers: Record<string, string>, declared: number, status = 200) {
  const header = SHP.slice(0, 100);
  new DataView(header.buffer).setInt32(24, declared / 2);
  const state = { pulls: 0, cancelled: false, ranges: [] as (string | undefined)[] };
  const ctx: DataReadContext = {
    ...context(),
    read: async (_path, init) => {
      state.ranges.push(init?.headers?.Range);
      const body = new ReadableStream<Uint8Array>(
        {
          pull: (controller) => controller.enqueue(state.pulls++ === 0 ? header : new Uint8Array(1024)),
          cancel: () => {
            state.cancelled = true;
          },
        },
        { highWaterMark: 0 },
      );
      return new Response(body, { status, headers });
    },
  };
  return { ctx, state };
}

describe('a .shp over the size limit', () => {
  const size = MAX_SHP_BYTES + 2 * 1024 * 1024;
  const cases: [string, Record<string, string>, number, number][] = [
    ['its length header', { 'content-length': String(size) }, 1000, 200],
    ['its range header', { 'content-range': `bytes 0-99/${size}`, 'content-length': '100' }, 1000, 206],
    ['the length the file declares', {}, size, 200],
  ];

  it.each(cases)('is refused from %s without reading it', async (_name, headers, declared, status) => {
    for (const read of [
      (ctx: DataReadContext) => shapefileMeshType.open(['m/f.shp'], {}, ctx),
      (ctx: DataReadContext) => shapefileMeshType.extent!(['m/f.shp'], {}, ctx),
    ]) {
      const { ctx, state } = large(headers, declared, status);
      await expect(read(ctx)).rejects.toThrow('m/f.shp is 202 MB');
      expect(state.pulls).toBeLessThanOrEqual(2);
      expect(state.cancelled).toBe(true);
    }
  });
});

describe('shapefileMeshType.extent', () => {
  it('comes from the .shp header, read by range', async () => {
    const { ctx, state } = large({}, SHP.length);
    expect(await shapefileMeshType.extent!(['m/f.shp'], {}, ctx)).toEqual([X, X + 310, Y, Y + 20, -405, 0]);
    expect(state.ranges).toEqual(['bytes=0-99']);
    expect(state.pulls).toBe(1);
    const meters = await shapefileMeshType.extent!(LISTED, { unit: 'm', where: { NAME: 'Beta' } }, context());
    expect(meters![4]).toBeCloseTo(-405 / 0.3048, 3);
  });
});

describe('starting settings', () => {
  const defaults = shapefileMeshType.defaults as Extract<typeof shapefileMeshType.defaults, (...args: never[]) => unknown>;

  it('takes color and colorBy from the options, else the palette', () => {
    expect(defaults({}, 1)).toEqual({ visible: true, color: PALETTE[1] });
    expect(defaults({ color: '#112233', colorBy: 'AGE' }, 0)).toEqual({ visible: true, color: '#112233', colorMode: 'property', property: 'AGE' });
    expect(defaults({ color: 'red', colorBy: 3 }, PALETTE.length)).toEqual({ visible: true, color: PALETTE[0] });
  });
});

describe('checkShapefileMeshOptions', () => {
  it('accepts known options and refuses the rest', () => {
    const good = { unit: 'm', where: { NAME: ['a'], AGE: 2 }, color: '#AbCdEf', colorBy: 'AGE' };
    expect(checkShapefileMeshOptions(good)).toEqual(good);
    expect(() => checkShapefileMeshOptions({ z: 'AGE' })).toThrow('unknown option');
    expect(() => checkShapefileMeshOptions({ unit: 'km' })).toThrow('unit');
    for (const where of [null, 'NAME', ['a']]) expect(() => checkShapefileMeshOptions({ where })).toThrow('where');
    for (const value of [null, [], {}, [null], true, NaN]) expect(() => checkShapefileMeshOptions({ where: { NAME: value } })).toThrow('"NAME"');
    expect(() => checkShapefileMeshOptions({ color: 'red' })).toThrow('color');
    expect(() => checkShapefileMeshOptions({ colorBy: '' })).toThrow('colorBy');
  });
});
