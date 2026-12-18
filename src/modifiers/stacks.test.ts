import { describe, expect, it } from 'vitest';
import { cellValue, readDelimited, type ColumnTable } from '@data-exp-lab/tables';
import { emptyDocument, validateDocument, type ViewerDocument } from '../model/document';
import { DocumentStore } from '../model/store';
import type { Change } from '../model/document';
import { addStep, copyStack, duplicateStep, moveStep, removeStep, setStepEnabled, setStepParam } from '../model/stacks';
import { StackRunner, type StackStatus } from './stackRunner';
import { paramsOf } from '../model/params';
import { CORE_STEPS, DERIVE, FILTER, RENAME, SAMPLE, SCALE, SELECT_COLUMNS, SORT, THIN, type StepEnv } from './steps';

const TABLE = readDelimited('x,y,z,unit\n0,0,10,a\n1,0,20,b\n2,0,30,a\n3,0,40,\n4,0,50,c\n');
const values = (t: ColumnTable, name: string) => {
  const c = t.columns.find((x) => x.name === name)!;
  return Array.from({ length: t.rows }, (_, r) => cellValue(c, r));
};
const noEnv: StepEnv = {
  sql: () => Promise.reject(new Error('no SQL here')),
  python: () => Promise.reject(new Error('no Python here')),
};

describe('stack steps', () => {
  it('filter rows by a column', async () => {
    expect(values(await FILTER.run(TABLE, { column: 'z', op: '>', value: '25' }, noEnv), 'z')).toEqual([30, 40, 50]);
    expect(values(await FILTER.run(TABLE, { column: 'unit', op: '=', value: 'a' }, noEnv), 'z')).toEqual([10, 30]);
    expect(values(await FILTER.run(TABLE, { column: 'unit', op: 'empty', value: '' }, noEnv), 'z')).toEqual([40]);
    expect(values(await FILTER.run(TABLE, { column: 'unit', op: 'contains', value: 'B' }, noEnv), 'z')).toEqual([20]);
    expect(() => FILTER.run(TABLE, { column: 'nope', op: '>', value: '1' }, noEnv)).toThrow(/no column nope/);
    expect(await FILTER.run(TABLE, { column: 'z', op: '>', value: ' ' }, noEnv)).toBe(TABLE);
  });

  it('thin, sample, sort and limit', async () => {
    expect(values(await THIN.run(TABLE, { every: 2 }, noEnv), 'z')).toEqual([10, 30, 50]);
    const a = await SAMPLE.run(TABLE, { percent: 50, seed: 7 }, noEnv);
    const b = await SAMPLE.run(TABLE, { percent: 50, seed: 7 }, noEnv);
    expect(values(a, 'z')).toEqual(values(b, 'z'));
    expect((await SAMPLE.run(TABLE, { percent: 100, seed: 1 }, noEnv)).rows).toBe(5);
    expect(values(await SORT.run(TABLE, { column: 'z', descending: true, limit: 2 }, noEnv), 'z')).toEqual([50, 40]);
    // Empty cells sort last either way.
    expect(values(await SORT.run(TABLE, { column: 'unit', descending: false, limit: 0 }, noEnv), 'unit')).toEqual(['a', 'a', 'b', 'c', null]);
  });

  it('choose, rename and scale columns', async () => {
    expect((await SELECT_COLUMNS.run(TABLE, { columns: ['x', 'z'] }, noEnv)).columns.map((c) => c.name)).toEqual(['x', 'z']);
    expect((await RENAME.run(TABLE, { column: 'unit', to: 'code' }, noEnv)).columns.map((c) => c.name)).toEqual(['x', 'y', 'z', 'code']);
    expect(() => RENAME.run(TABLE, { column: 'unit', to: 'z' }, noEnv)).toThrow(/already/);
    expect(values(await SCALE.run(TABLE, { column: 'z', scale: 2, offset: 1 }, noEnv), 'z')).toEqual([21, 41, 61, 81, 101]);
    expect(() => SCALE.run(TABLE, { column: 'unit', scale: 2, offset: 0 }, noEnv)).toThrow(/not numbers/);
  });

  it('add a column with SQL, replacing one of the same name', async () => {
    const queries: string[] = [];
    const env: StepEnv = { ...noEnv, sql: async (input, q) => (queries.push(q), input) };
    await DERIVE.run(TABLE, { name: 'depth', expression: '100 - z' }, env);
    await DERIVE.run(TABLE, { name: 'z', expression: 'z * 2' }, env);
    expect(queries).toEqual(['SELECT *, (100 - z) AS "depth" FROM input', 'SELECT * REPLACE ((z * 2) AS "z") FROM input']);
  });

  it('fill in parameters a step does not give', () => {
    expect(paramsOf(SCALE, { params: { column: 'z' } })).toEqual({ column: 'z', scale: 1, offset: 0 });
    expect(paramsOf(THIN, { params: { every: 'ten' } })).toEqual({ every: 10 });
  });
});

describe('stacks in the document', () => {
  const at = (doc: ViewerDocument, changes: Change[]): ViewerDocument => {
    const store = new DocumentStore(doc);
    store.apply(changes, 'test');
    return store.doc;
  };

  it('add, change, move, copy and remove steps', () => {
    let doc = emptyDocument();
    doc = at(doc, addStep(doc, 'pts', 'thin', { every: 3 }).changes);
    doc = at(doc, addStep(doc, 'pts', 'thin').changes);
    expect(doc.stacks.pts.map((s) => s.id)).toEqual(['thin', 'thin_2']);
    doc = at(doc, setStepParam(doc, 'pts', 'thin_2', 'every', 5));
    doc = at(doc, setStepEnabled(doc, 'pts', 'thin', false));
    doc = at(doc, moveStep(doc, 'pts', 'thin_2', -1));
    expect(doc.stacks.pts.map((s) => [s.id, s.enabled, s.params.every])).toEqual([
      ['thin_2', true, 5],
      ['thin', false, 3],
    ]);
    expect(moveStep(doc, 'pts', 'thin_2', -1)).toEqual([]);
    doc = at(doc, duplicateStep(doc, 'pts', 'thin_2'));
    expect(doc.stacks.pts.map((s) => s.id)).toEqual(['thin_2', 'thin_3', 'thin']);
    doc = at(doc, copyStack(doc, 'pts', ['other', 'pts']));
    expect(doc.stacks.other).toEqual(doc.stacks.pts);
    expect(doc.stacks.other).not.toBe(doc.stacks.pts);
    expect(() => validateDocument(doc)).not.toThrow();
    for (const id of ['thin_2', 'thin_3', 'thin']) doc = at(doc, removeStep(doc, 'pts', id));
    expect('pts' in doc.stacks).toBe(false);
  });

  it('are checked when a document is read', () => {
    const doc = { ...emptyDocument(), stacks: { pts: [{ id: 'a', type: 'thin', enabled: true, params: { every: { no: 1 } } }] } };
    expect(() => validateDocument(doc)).toThrow(/stacks\.pts\.0\.params\.every/);
    const twice = { ...emptyDocument(), stacks: { pts: [0, 1].map(() => ({ id: 'a', type: 'thin', enabled: true, params: {} })) } };
    expect(() => validateDocument(twice)).toThrow(/stacks\.pts\.1\.id/);
  });
});

describe('the stack runner', () => {
  function setup(stacks: ViewerDocument['stacks'], data: Record<string, ColumnTable> = { pts: TABLE }) {
    const doc = { current: { ...emptyDocument(), stacks } };
    const shown = new Map<string, ColumnTable | null>();
    const statuses = new Map<string, StackStatus | null>();
    const tokens = new Map<string, object>(Object.keys(data).map((k) => [k, {}]));
    const runner = new StackRunner({
      doc: () => doc.current,
      stepTypes: () => CORE_STEPS,
      input: (id) => (data[id] ? { kind: 'points', table: data[id], token: tokens.get(id)! } : null),
      env: noEnv,
      output: (id, t) => {
        if (t && !t.columns.some((c) => c.name === 'z')) throw new Error('no elevation column');
        shown.set(id, t);
      },
      status: (id, s) => statuses.set(id, s),
    });
    return { doc, shown, statuses, runner, tokens, data };
  }

  it('applies the steps in order and says what each made', async () => {
    const { shown, statuses, runner } = setup({
      pts: [
        { id: 'f', type: 'filter', enabled: true, params: { column: 'z', op: '>=', value: '20' } },
        { id: 't', type: 'thin', enabled: true, params: { every: 2 } },
      ],
    });
    await runner.check();
    expect(values(shown.get('pts')!, 'z')).toEqual([20, 40]);
    const s = statuses.get('pts')!;
    expect(s.state).toBe('done');
    expect([s.steps.f.rows, s.steps.t.rows]).toEqual([4, 2]);
    expect(s.message).toBe('5 rows in, 2 rows out.');
  });

  it('passes over a step that fails or is off, and marks it', async () => {
    const { shown, statuses, runner } = setup({
      pts: [
        { id: 'bad', type: 'filter', enabled: true, params: { column: 'nope', op: '>', value: '1' } },
        { id: 'off', type: 'thin', enabled: false, params: { every: 5 } },
        { id: 'gone', type: 'no-such-step', enabled: true, params: {} },
        { id: 'ok', type: 'sort', enabled: true, params: { column: 'z', descending: true, limit: 1 } },
      ],
    });
    await runner.check();
    expect(values(shown.get('pts')!, 'z')).toEqual([50]);
    const s = statuses.get('pts')!;
    expect(s.state).toBe('error');
    expect(s.steps.bad).toMatchObject({ state: 'error', rows: 5 });
    expect(s.steps.bad.message).toMatch(/no column nope/);
    expect(s.steps.off.state).toBe('off');
    expect(s.steps.gone.message).toMatch(/no step type/);
  });

  it('shows the item’s own data when the result cannot be shown, or no step is on', async () => {
    const { doc, shown, statuses, runner } = setup({ pts: [{ id: 'c', type: 'select-columns', enabled: true, params: { columns: ['x', 'y'] } }] });
    await runner.check();
    expect(shown.get('pts')).toBeNull();
    expect(statuses.get('pts')!.message).toMatch(/cannot be shown: no elevation/);
    doc.current = { ...doc.current, stacks: { pts: [{ id: 'c', type: 'select-columns', enabled: false, params: {} }] } };
    await runner.check();
    expect(statuses.get('pts')!.message).toMatch(/No steps on/);
  });

  it('runs again only when the stack or the data change, and lets go of a stack taken away', async () => {
    const { doc, shown, statuses, runner, tokens } = setup({ pts: [{ id: 't', type: 'thin', enabled: true, params: { every: 2 } }] });
    await runner.check();
    const first = shown.get('pts');
    await runner.check();
    expect(shown.get('pts')).toBe(first);
    tokens.set('pts', {});
    await runner.check();
    expect(shown.get('pts')).not.toBe(first);
    doc.current = { ...doc.current, stacks: {} };
    await runner.check();
    expect(shown.get('pts')).toBeNull();
    expect(statuses.get('pts')).toBeNull();
  });

  it('waits for an item with no data yet', async () => {
    const { statuses, runner } = setup({ later: [{ id: 't', type: 'thin', enabled: true, params: {} }] });
    await runner.check();
    expect(statuses.get('later')!.state).toBe('waiting');
  });
});
