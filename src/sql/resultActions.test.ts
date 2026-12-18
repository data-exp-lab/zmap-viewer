import { describe, expect, it } from 'vitest';
import { readDelimited } from '@data-exp-lab/tables';
import { emptyDocument } from '../model/document';
import type { ViewerContext } from '../plugins/types';
import { holesUnavailable, MAKE_MODIFIER, pointsUnavailable, tablesNamed } from './resultActions';

describe('result actions', () => {
  it('find the tables a query names, as whole words', () => {
    expect(tablesNamed('SELECT * FROM Holes_Collar c JOIN geol g ON true', ['holes_collar', 'geol', 'holes', 'other'])).toEqual(['holes_collar', 'geol']);
  });

  it('say why a result cannot be points or holes', () => {
    expect(pointsUnavailable(readDelimited('x,y,z\n1,2,3\n'), false)).toBeNull();
    expect(pointsUnavailable(readDelimited('lon,lat,z\n1,2,3\n'), false)).toMatch(/coordinate system/);
    expect(pointsUnavailable(readDelimited('lon,lat,z\n1,2,3\n'), true)).toBeNull();
    expect(pointsUnavailable(readDelimited('x,y\n1,2\n'), true)).toMatch(/z/);
    expect(pointsUnavailable(readDelimited('x,y,z\n'), true)).toMatch(/no rows/);
    expect(holesUnavailable(readDelimited('api,fmtop,fmbase\n1,0,10\n'))).toBeNull();
    expect(holesUnavailable(readDelimited('q,r\n1,2\n'))).toMatch(/hole id/);
  });

  it('make a modifier that reads the tables the query names', () => {
    const applied: unknown[] = [];
    const opened: string[] = [];
    const doc = emptyDocument();
    const ctx = {
      doc: { value: doc },
      status: { value: { tables: [] } },
      store: { apply: (c: unknown[]) => applied.push(...c) },
      workspace: { open: (id: string) => opened.push(id) },
    } as unknown as ViewerContext;
    const r = { table: readDelimited('a\n1\n'), query: 'SELECT * FROM geol', tables: ['geol'] };
    expect(MAKE_MODIFIER.unavailable?.({ ...r, tables: [] }, ctx)).toMatch(/no layer/);
    expect(MAKE_MODIFIER.run(r, ctx)).toMatch(/sql_result/);
    expect(applied).toEqual([{ path: ['modifiers', 'sql_result'], value: expect.objectContaining({ inputs: { geol: 'geol' }, query: 'SELECT * FROM geol' }) }]);
    expect(opened).toEqual(['modifiers']);
  });
});
