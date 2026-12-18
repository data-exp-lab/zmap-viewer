import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HOLE_SCHEMAS, readHoleTables } from '@data-exp-lab/formats';
import { readDelimited, rowRecord, type ColumnTable } from '@data-exp-lab/tables';
import { layerTables, type LayerTable } from '../data/layerTables';
import { emptyDocument, type Modifier, type ViewerDocument } from '../model/document';
import { newScript } from '../model/scripts';
import type { SqlDatabase } from '../sql/database';
import { openTestDatabase } from '../sql/testDatabase';
import { tableToCsv, withLonLat } from './output';
import { ModifierRunner, type ModifierState } from './runner';
import { CSV_TO_BOREHOLES, GENERATE_SQL } from './templates';

// Synthetic tables with the GEOSTORM column names: ids are numbers in both.
const collar = readDelimited('API,UTM_X,UTM_Y,BORE_ID,TD,ELEV_FT\n101,1000,2000,A-1,300,600\n102,1500,2500,A-2,250,610\n');
const intervals = readDelimited('api,fmtop,fmbase,LITHOLOGY,ELEV_FT\n101,0,100,Drift,600\n101,100,300,Shale,600\n102,0,250,Sand,610\n');
// The same with text ids in the collar table.
const textCollar = readDelimited('hole,x,y\nH101,1,2\n');

let db: SqlDatabase;
beforeAll(async () => {
  db = await openTestDatabase();
}, 60_000);
afterAll(async () => {
  await db?.close();
});

const shape = (name: string, t: ColumnTable) => ({ name, columns: t.columns.map((c) => ({ name: c.name, type: c.type })) });

describe('output', () => {
  it('writes a table as CSV the readers read back', () => {
    const t = readDelimited('a,b\n1,"x, y"\n,z\n');
    const back = readDelimited(tableToCsv(t));
    expect([rowRecord(back, 0), rowRecord(back, 1)]).toEqual([
      { a: 1, b: 'x, y' },
      { a: null, b: 'z' },
    ]);
  });

  it('adds longitude and latitude from x and y, under names not taken', () => {
    const t = readDelimited('x,y,lon\n1,2,9\n');
    const r = withLonLat(t, 'x', 'y', (x, y) => {
      x[0] += 100;
      y[0] += 200;
    });
    expect([r.lon, r.lat]).toEqual(['lon_2', 'lat_2']);
    expect(rowRecord(r.table, 0)).toMatchObject({ x: 1, lon_2: 101, lat_2: 202 });
  });
});

describe('CSV → boreholes', () => {
  it('joins collars and intervals into holes the hole reader reads with the GEOSTORM schema', async () => {
    const made = CSV_TO_BOREHOLES.make({ collar: shape('raw_collar', collar), intervals: shape('raw_geol', intervals) }, { holeSchemas: HOLE_SCHEMAS });
    expect(made.as).toEqual({ kind: 'holes', schema: 'isgs-geostorm', crs: null });
    await db.sync(new Map([['raw_collar', collar], ['raw_geol', intervals]]));
    const { fromArrow } = await import('@data-exp-lab/tables');
    const result = await fromArrow(await db.run(new Map(), { collar: 'raw_collar', intervals: 'raw_geol' }, made.query));
    expect(result.rows).toBe(3);
    // The interval table's ELEV_FT is taken, the collar's left out: no duplicate names.
    expect(new Set(result.columns.map((c) => c.name.toLowerCase())).size).toBe(result.columns.length);
    const set = readHoleTables([{ name: 'r', text: tableToCsv(result) }], { schema: HOLE_SCHEMAS[0] });
    expect(set.holes.map((h) => [h.id, h.depth, h.xy])).toEqual([
      ['101', 300, [1000, 2000]],
      ['102', 250, [1500, 2500]],
    ]);
    expect(set.holes[0].values.LITHOLOGY.categories).toEqual(['Drift', 'Shale']);
  });

  it('reads one table as it is, matches number and text ids, and says when there is no id column', () => {
    expect(CSV_TO_BOREHOLES.make({ collar: shape('c', collar) }, { holeSchemas: HOLE_SCHEMAS }).query).toBe('SELECT * FROM collar');
    const mixed = CSV_TO_BOREHOLES.make({ collar: shape('c', textCollar), intervals: shape('i', intervals) }, { holeSchemas: [] });
    expect(mixed.query).toContain('CAST(CAST(i."api" AS BIGINT) AS VARCHAR) = c."hole"');
    expect(() => CSV_TO_BOREHOLES.make({ collar: shape('c', readDelimited('q,r\n1,2\n')) }, { holeSchemas: [] })).toThrow(/no hole id column/);
  });
});

/** A host over a document and tables by name, recording what the runner made. */
function host(doc: { current: ViewerDocument }, tables: Map<string, ColumnTable>) {
  const outputs = new Map<string, ColumnTable | null>();
  const states = new Map<string, ModifierState | null>();
  let runs = 0;
  const tableList = (): LayerTable[] => {
    const standalone = [...tables].map(([id, table]) => ({ id, label: id, table }));
    for (const [id, t] of outputs) if (t) standalone.push({ id, label: id, table: t });
    return layerTables({ layers: [], dataTable: () => null, layerData: () => null, transform: null, tables: standalone });
  };
  const runner = new ModifierRunner({
    doc: () => doc.current,
    tables: tableList,
    database: async () => ({
      run: (t, i, q) => {
        runs++;
        return db.run(t, i, q);
      },
    }),
    python: () => Promise.reject(new Error('no Python here')),
    output: (id, _m, result) => {
      outputs.set(id, result);
      return { summary: result ? `${result.rows} rows` : '', warnings: [] };
    },
    status: (id, s) => states.set(id, s),
  });
  return { runner, outputs, states, runs: () => runs };
}

const sqlModifier = (inputs: Record<string, string>, query: string, script: string | null = null): Modifier => ({
  label: 'm',
  op: 'sql',
  inputs,
  query,
  script,
  as: { kind: 'table', schema: null, crs: null },
  enabled: true,
});

describe('ModifierRunner', () => {
  const nums = readDelimited('v\n1\n2\n3\n');
  const more = readDelimited('v\n10\n20\n');

  it('runs a modifier, and again only when its query or its input data change', async () => {
    const doc = { current: { ...emptyDocument(), modifiers: { big: sqlModifier({ input: 'nums' }, 'SELECT * FROM input WHERE v > 1') } } };
    const tables = new Map([['nums', nums]]);
    const h = host(doc, tables);
    await h.runner.check();
    expect(h.outputs.get('big')?.rows).toBe(2);
    expect(h.states.get('big')).toMatchObject({ state: 'done', message: '2 rows' });
    await h.runner.check();
    expect(h.runs()).toBe(1);
    tables.set('nums', readDelimited('v\n5\n6\n7\n8\n'));
    await h.runner.check();
    expect(h.outputs.get('big')?.rows).toBe(4);
    expect(h.runs()).toBe(2);
  });

  it('serves several modifiers from one script, each with its own tables', async () => {
    let doc = { ...emptyDocument() };
    const { id: script, changes } = newScript(doc, 'sql', 'SELECT sum(v)::INT AS total FROM input');
    doc = { ...doc, scripts: { [script]: changes[0].value as ViewerDocument['scripts'][string] } };
    doc.modifiers = { a: sqlModifier({ input: 'nums' }, '', script), b: sqlModifier({ input: 'more' }, '', script) };
    const h = host({ current: doc }, new Map([['nums', nums], ['more', more]]));
    await h.runner.check();
    expect(rowRecord(h.outputs.get('a')!, 0).total).toBe(6);
    expect(rowRecord(h.outputs.get('b')!, 0).total).toBe(30);
  });

  it('runs a modifier that reads another one’s output after it, and waits for tables not there', async () => {
    const doc = {
      current: {
        ...emptyDocument(),
        modifiers: {
          first: sqlModifier({ input: 'nums' }, 'SELECT v * 2 AS v FROM input'),
          second: sqlModifier({ input: 'first' }, 'SELECT max(v)::INT AS top FROM input'),
          third: sqlModifier({ input: 'nowhere' }, 'SELECT 1'),
        },
      },
    };
    const h = host(doc, new Map([['nums', nums]]));
    await h.runner.check();
    expect(rowRecord(h.outputs.get('second')!, 0).top).toBe(6);
    expect(h.states.get('third')).toMatchObject({ state: 'waiting' });
  });

  it('reports errors and its own output as an input, and takes outputs away when off or gone', async () => {
    const doc: { current: ViewerDocument } = {
      current: {
        ...emptyDocument(),
        modifiers: { bad: sqlModifier({ input: 'nums' }, 'SELECT nope FROM input'), loop: sqlModifier({ input: 'loop' }, 'SELECT 1 AS v') },
      },
    };
    const h = host(doc, new Map([['nums', nums], ['loop', more]]));
    await h.runner.check();
    expect(h.states.get('bad')?.state).toBe('error');
    expect(h.outputs.get('bad')).toBeNull();
    expect(h.states.get('loop')).toMatchObject({ state: 'error', message: expect.stringMatching(/own output/) });

    doc.current = { ...doc.current, modifiers: { ok: sqlModifier({ input: 'nums' }, 'SELECT * FROM input') } };
    await h.runner.check();
    expect(h.outputs.get('ok')?.rows).toBe(3);
    doc.current = { ...doc.current, modifiers: { ok: { ...doc.current.modifiers.ok!, enabled: false } } };
    await h.runner.check();
    expect(h.outputs.get('ok')).toBeNull();
    doc.current = { ...doc.current, modifiers: {} };
    await h.runner.check();
    expect(h.states.get('ok')).toBeNull();
  });
});

describe('Python modifiers', () => {
  it('get their inputs as tables by name, and report what they printed', async () => {
    const nums = readDelimited('v\n1\n2\n');
    const doc = { current: { ...emptyDocument(), modifiers: { py: { ...sqlModifier({ t: 'nums' }, 'result = t'), op: 'python' as const } } } };
    const h = host(doc, new Map([['nums', nums]]));
    const seen: Record<string, ColumnTable>[] = [];
    const runner = new ModifierRunner({
      ...(h.runner as unknown as { host: ConstructorParameters<typeof ModifierRunner>[0] }).host,
      python: async (_code, inputs) => {
        seen.push({ ...inputs });
        return { table: inputs.t, printed: ['hello'] };
      },
    });
    await runner.check();
    expect(seen[0].t).toBe(nums);
    expect(h.outputs.get('py')).toBe(nums);
    expect(h.states.get('py')).toMatchObject({ state: 'done', warnings: ['It printed: hello'] });
  });

  it('use only scripts of their language', async () => {
    let doc = emptyDocument();
    const { id, changes } = newScript(doc, 'sql', 'SELECT 1');
    doc = { ...doc, scripts: { [id]: changes[0].value as ViewerDocument['scripts'][string] } };
    doc.modifiers = { py: { ...sqlModifier({}, '', id), op: 'python' } };
    const h = host({ current: doc }, new Map());
    await h.runner.check();
    expect(h.states.get('py')).toMatchObject({ state: 'error', message: expect.stringMatching(/no Python script/) });
  });
});

describe('modifiers with no inputs', () => {
  it('make all of their data, once', async () => {
    const made = GENERATE_SQL.make({}, { holeSchemas: [] });
    const doc = { current: { ...emptyDocument(), modifiers: { gen: { ...sqlModifier({}, made.query), as: made.as } } } };
    const h = host(doc, new Map());
    await h.runner.check();
    expect(h.outputs.get('gen')?.rows).toBe(100);
    expect(rowRecord(h.outputs.get('gen')!, 99)).toEqual({ x: 9900, y: 4950, z: 401 });
    await h.runner.check();
    expect(h.runs()).toBe(1);
  });
});
