import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConsoleLogger, createDuckDB, LogLevel, NODE_RUNTIME } from '@duckdb/duckdb-wasm/blocking';
import { fromArrow, readDelimited, rowRecord } from '@data-exp-lab/tables';
import { readHoleTables } from '@data-exp-lab/formats';
import { catalog, columnSummary, pointsTable, sqlIdentifier, tablesFor } from './catalog';
import { quoteIdent, SqlDatabase, tableName } from './database';

const require = createRequire(import.meta.url);
const dist = require.resolve('@duckdb/duckdb-wasm/dist/duckdb-eh.wasm').replace(/duckdb-eh\.wasm$/, '');

let db: SqlDatabase;

beforeAll(async () => {
  const duck = await createDuckDB(
    {
      mvp: { mainModule: `${dist}duckdb-mvp.wasm`, mainWorker: `${dist}duckdb-node-mvp.worker.cjs` },
      eh: { mainModule: `${dist}duckdb-eh.wasm`, mainWorker: `${dist}duckdb-node-eh.worker.cjs` },
    },
    new ConsoleLogger(LogLevel.ERROR),
    NODE_RUNTIME,
  );
  await duck.instantiate();
  db = await SqlDatabase.open(duck.connect());
}, 60_000);

afterAll(async () => {
  await db?.close();
});

const samples = readDelimited('sample_id,x,y,z,Au_ppb,lith\nA,1,2,-5,1.5,Shale\nB,3,4,-6,,Sand\nC,5,6,-7,9,Shale\n');

describe('SqlDatabase', () => {
  it('queries tables put in, and reads results back as columns', async () => {
    await db.sync(new Map([['samples', samples]]));
    const result = await db.query('SELECT lith, count(*)::INT AS n, avg(Au_ppb) AS au FROM samples GROUP BY lith ORDER BY lith');
    const back = await fromArrow(result);
    expect([rowRecord(back, 0), rowRecord(back, 1)]).toEqual([
      { lith: 'Sand', n: 1, au: null },
      { lith: 'Shale', n: 2, au: 5.25 },
    ]);
  });

  it('puts a table in again only when it changes, and drops tables that are gone', async () => {
    await db.sync(new Map([['samples', samples]]));
    await db.query('INSERT INTO samples VALUES (\'D\', 0, 0, 0, 0, \'Shale\')');
    await db.sync(new Map([['samples', samples]]));
    expect((await db.query('SELECT count(*)::INT AS n FROM samples')).get(0)?.toJSON()).toEqual({ n: 4 });
    const fewer = readDelimited('sample_id,x\nA,1\n');
    await db.sync(new Map([['samples', fewer], ['other', samples]]));
    expect((await db.query('SELECT count(*)::INT AS n FROM samples')).get(0)?.toJSON()).toEqual({ n: 1 });
    await db.sync(new Map([['other', samples]]));
    expect(db.names).toEqual(['other']);
    await expect(db.query('SELECT * FROM samples')).rejects.toThrow(/samples/);
  });

  it('describes a table with SUMMARIZE', async () => {
    await db.sync(new Map([['samples', samples]]));
    const back = await fromArrow(await db.query('SUMMARIZE samples'));
    const names = back.columns.find((c) => c.name === 'column_name')!;
    expect(Array.from({ length: back.rows }, (_, k) => rowRecord(back, k).column_name)).toEqual(['sample_id', 'x', 'y', 'z', 'Au_ppb', 'lith']);
    expect(names.type).toBe('category');
  });

  it('reads no URLs or files, installs no extensions, and cannot be opened up again', async () => {
    await expect(db.query("SELECT * FROM read_csv('https://example.com/x.csv')")).rejects.toThrow(/disabled by configuration/);
    await expect(db.query("SELECT * FROM read_csv('/etc/hostname')")).rejects.toThrow(/disabled by configuration/);
    await expect(db.query('LOAD spatial')).rejects.toThrow(/disabled through configuration/);
    await expect(db.query('SELECT ST_Point(1, 2)')).rejects.toThrow(/spatial extension/);
    await expect(db.query('SET enable_external_access = true')).rejects.toThrow(/while database is running/);
  });
});

describe('names', () => {
  it('makes layer ids into table names and quotes identifiers', () => {
    expect(tableName('synthetic_samples')).toBe('synthetic_samples');
    expect(tableName('wells:SYN-001')).toBe('wells_syn_001');
    expect(tableName('3dep')).toBe('t_3dep');
    expect(quoteIdent('a"b')).toBe('"a""b"');
    expect(sqlIdentifier('Au_ppb')).toBe('Au_ppb');
    expect(sqlIdentifier('Au (ppb)')).toBe('"Au (ppb)"');
    expect(sqlIdentifier('2nd')).toBe('"2nd"');
    expect(columnSummary(samples.columns[0])).toBe('category, 3 values');
    expect(columnSummary(samples.columns[1])).toBe('number');
  });
});

describe('catalog', () => {
  it('lists data tables and point layers, with unique names', () => {
    const points = { positions: new Float32Array([1, 2, 3]), origin: [100, 200, 0] as [number, number, number], elevations: new Float32Array([3]), channels: [{ name: 'Z', type: 'number' as const, values: new Float64Array([7]) }] };
    const layers = [
      { id: 'samples', label: 'Samples', kind: 'points', origin: 'dataset', data: 'ready', error: '' },
      { id: 'Samples', label: 'Lidar', kind: 'points', origin: 'remote', data: 'ready', error: '' },
      { id: 'late', label: 'Late', kind: 'points', origin: 'dataset', data: 'none', error: '' },
      { id: 'top', label: 'Top', kind: 'surface', origin: 'dataset', data: 'ready', error: '' },
    ] as const;
    const list = catalog({
      layers: layers as never,
      dataTable: (id) => (id === 'samples' ? samples : null),
      layerData: (id) => (id === 'Samples' ? { kind: 'points', points } : null),
      transform: null,
    });
    expect(list.map((t) => [t.name, t.layer])).toEqual([['samples', 'samples'], ['samples_2', 'Samples']]);
    expect(rowRecord(list[1].table(), 0)).toEqual({ x: 101, y: 202, z: 3, Z_channel: 7 });
    expect(pointsTable(points)).toBe(list[1].table());
  });
});

describe('hole tables in SQL', () => {
  it('joins a hole set\'s header and lithology', async () => {
    const set = readHoleTables([
      { name: 'collars.csv', text: 'hole,lon,lat,elevation\nH1,-89,40,700\nH2,-88,41,710\n' },
      { name: 'lith.csv', text: 'hole,from,to,lith\nH1,0,10,clay\nH1,10,25,sand\nH2,0,5,clay\n' },
    ]);
    const group = { id: 'wells', label: 'Wells' };
    const list = catalog({
      layers: set.holes.map((h) => ({ id: `wells_${h.id}`, label: h.id, kind: 'hole', origin: 'dataset', data: 'ready', error: '', group })) as never,
      dataTable: () => null,
      layerData: (id) => {
        const hole = set.holes.find((h) => `wells_${h.id}` === id);
        return hole ? { kind: 'hole', hole, set } : null;
      },
      transform: null,
    });
    const query = 'SELECT h.hole, h.elevation - l."to" AS base FROM wells_header h JOIN wells_lithology l USING (hole) WHERE l.lith = \'clay\' ORDER BY 1';
    await db.sync(tablesFor(list, query, db.names));
    const back = await fromArrow(await db.query(query));
    expect([rowRecord(back, 0), rowRecord(back, 1)]).toEqual([
      { hole: 'H1', base: 690 },
      { hole: 'H2', base: 705 },
    ]);
  });
});

describe('run', () => {
  it('reads inputs by the names given, over tables of those names, and leaves no views behind', async () => {
    const other = readDelimited('sample_id,x\nZ,100\n');
    await db.sync(new Map([['samples', samples], ['other', other]]));
    // "other" stands for samples here, though a table of that name exists.
    const back = await fromArrow(await db.run(new Map(), { other: 'samples' }, 'SELECT count(*)::INT AS n FROM other'));
    expect(rowRecord(back, 0).n).toBe(3);
    const after = await fromArrow(await db.query('SELECT count(*)::INT AS n FROM other'));
    expect(rowRecord(after, 0).n).toBe(1);
  });

  it('puts in the tables it is given, and drops its views when the query fails', async () => {
    const extra = readDelimited('k\n1\n2\n');
    await expect(db.run(new Map([['extra', extra]]), { t: 'extra' }, 'SELECT nope FROM t')).rejects.toThrow();
    await expect(db.query('SELECT * FROM t')).rejects.toThrow();
    const back = await fromArrow(await db.run(new Map(), { t: 'extra' }, 'SELECT sum(k)::INT AS s FROM t'));
    expect(rowRecord(back, 0).s).toBe(3);
  });
});

describe('stack steps', () => {
  it('run over their input as input, leaving no table or view behind', async () => {
    const t = readDelimited('a,b\n1,2\n3,4\n');
    const back = await fromArrow(await db.over(t, 'SELECT *, a * 10 + b AS c FROM input'));
    expect([rowRecord(back, 0), rowRecord(back, 1)]).toEqual([
      { a: 1, b: 2, c: 12 },
      { a: 3, b: 4, c: 34 },
    ]);
    await expect(db.over(t, 'SELECT nope FROM input')).rejects.toThrow();
    await expect(db.query('SELECT * FROM input')).rejects.toThrow();
    await expect(db.query('SELECT * FROM __step_input')).rejects.toThrow();
    expect(db.names).not.toContain('__step_input');
  });
});

describe('results', () => {
  it('read decimals at their scale, negative and fractional ones too', async () => {
    const back = await fromArrow(await db.query('SELECT 12.5 AS a, -3.25 AS b, 99 * 100.0 AS c, CAST(-0.001 AS DECIMAL(18, 3)) AS d, CAST(123456789.123 AS DECIMAL(38, 3)) AS e'));
    expect(rowRecord(back, 0)).toEqual({ a: 12.5, b: -3.25, c: 9900, d: -0.001, e: 123456789.123 });
  });
});
