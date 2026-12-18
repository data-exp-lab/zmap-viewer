import { describe, expect, it } from 'vitest';
import { Bool, Date_, DateUnit, Field, Float64, Int64, List, Table, tableFromIPC, tableToIPC, vectorFromArray } from 'apache-arrow';
import { fromArrow } from './fromArrow.ts';
import { toArrow } from './arrow.ts';
import { cellValue, rowRecord, summarizeColumn, takeRows } from './columns.ts';
import { detectDelimiter, MAX_COLUMNS, readDelimited } from './delimited.ts';
import { detectRoles } from './roles.ts';

const CSV = 'id,Easting (ft),northing_ft,Elevation,Au_ppb,lith\nA,100,200,-50,1.5,Shale\nB,110,210,-60,,Sand\nC,120,220,-70,NA,Shale\n';

describe('readDelimited', () => {
  it('types columns as numbers or categories, with empty values', () => {
    const t = readDelimited(CSV);
    expect(t.rows).toBe(3);
    expect(t.columns.map((c) => [c.name, c.type])).toEqual([
      ['id', 'category'],
      ['Easting (ft)', 'number'],
      ['northing_ft', 'number'],
      ['Elevation', 'number'],
      ['Au_ppb', 'number'],
      ['lith', 'category'],
    ]);
    const au = t.columns[4];
    expect(au.type === 'number' && Array.from(au.values)).toEqual([1.5, NaN, NaN]);
    const lith = t.columns[5];
    expect(lith.type === 'category' && [Array.from(lith.codes), lith.categories]).toEqual([[0, 1, 0], ['Shale', 'Sand']]);
  });

  it('finds the delimiter from the header', () => {
    expect(detectDelimiter('a\tb\tc\n1\t2\t3')).toBe('\t');
    expect(detectDelimiter('a;b\n1,5;2')).toBe(';');
    expect(detectDelimiter('a|b|c')).toBe('|');
    expect(detectDelimiter('single')).toBe(',');
    expect(readDelimited('x\ty\n1\t2\n').columns.map((c) => c.name)).toEqual(['x', 'y']);
  });

  it('names blank and repeated headers, skips blank lines, and treats mixed columns as categories', () => {
    const t = readDelimited('a,,a\n1,x,2\n\n3,y,oops\n');
    expect(t.columns.map((c) => c.name)).toEqual(['a', 'column_2', 'a_2']);
    expect(t.rows).toBe(2);
    expect(t.columns[2].type).toBe('category');
  });

  it('rejects what is not a table', () => {
    expect(() => readDelimited('')).toThrow('no header');
    expect(() => readDelimited(Array.from({ length: MAX_COLUMNS + 1 }, (_, i) => `c${i}`).join(','))).toThrow('columns');
    expect(() => readDelimited('a\n1', { delimiter: ';;' })).toThrow('one character');
  });
});

describe('columns', () => {
  const t = readDelimited(CSV);
  it('gives cells, records and summaries', () => {
    expect(cellValue(t.columns[4], 1)).toBeNull();
    expect(rowRecord(t, 0)).toEqual({ id: 'A', 'Easting (ft)': 100, northing_ft: 200, Elevation: -50, Au_ppb: 1.5, lith: 'Shale' });
    expect(summarizeColumn(t.columns[3])).toEqual({ name: 'Elevation', type: 'number', range: [-70, -50] });
    expect(summarizeColumn(t.columns[4]).range).toEqual([1.5, 1.5]);
    expect(summarizeColumn(t.columns[5]).categories).toEqual(['Shale', 'Sand']);
  });

  it('takes rows in a given order', () => {
    const lith = takeRows(t.columns[5], [2, 1]);
    expect(lith.type === 'category' && Array.from(lith.codes)).toEqual([0, 1]);
  });
});

describe('detectRoles', () => {
  it('finds coordinates, elevation and id from common names', () => {
    expect(detectRoles(['id', 'Easting (ft)', 'northing_ft', 'Elevation', 'Au_ppb'])).toEqual({ x: 'Easting (ft)', y: 'northing_ft', z: 'Elevation', id: 'id' });
    expect(detectRoles(['Latitude', 'LONGITUDE', 'depth_m', 'Sample ID'])).toEqual({ lat: 'Latitude', lon: 'LONGITUDE', depth: 'depth_m', id: 'Sample ID' });
    expect(detectRoles(['gold', 'copper'])).toEqual({});
  });
});

describe('toArrow', () => {
  it('makes an Arrow table with nulls, which survives IPC', async () => {
    const t = readDelimited(CSV);
    const table = await toArrow(t);
    expect(table.numRows).toBe(3);
    expect(table.schema.fields.map((f) => [f.name, String(f.type)])).toEqual([
      ['id', 'Dictionary<Int32, Utf8>'],
      ['Easting (ft)', 'Float64'],
      ['northing_ft', 'Float64'],
      ['Elevation', 'Float64'],
      ['Au_ppb', 'Float64'],
      ['lith', 'Dictionary<Int32, Utf8>'],
    ]);
    const back = tableFromIPC(tableToIPC(table));
    expect(back.getChild('Au_ppb')?.toArray()[0]).toBe(1.5);
    expect(back.getChild('Au_ppb')?.get(1)).toBeNull();
    expect(back.getChild('lith')?.get(1)).toBe('Sand');
    expect(back.toArray()[2].toJSON()).toMatchObject({ id: 'C', Elevation: -70, Au_ppb: null });
  });

  it('uses the column arrays as they are', async () => {
    const t = readDelimited('v\n1\n2\n');
    const table = await toArrow(t);
    const values = t.columns[0].type === 'number' ? t.columns[0].values : null;
    expect(table.getChild('v')?.data[0].values.buffer).toBe(values?.buffer);
  });
});

describe('fromArrow', () => {
  it('reads back what toArrow writes', async () => {
    const t = readDelimited(CSV);
    const back = await fromArrow(tableFromIPC(tableToIPC(await toArrow(t))));
    expect(back.rows).toBe(3);
    expect(back.skipped).toEqual([]);
    expect(back.columns.map((c) => [c.name, c.type])).toEqual(t.columns.map((c) => [c.name, c.type]));
    expect(rowRecord(back, 1)).toEqual(rowRecord(t, 1));
  });

  it('turns integers, dates and booleans into numbers and categories, and skips lists', async () => {
    const table = new Table({
      n: vectorFromArray([1n, null, 3n], new Int64()),
      d: vectorFromArray([new Date(0), new Date(86_400_000), null], new Date_(DateUnit.MILLISECOND)),
      ok: vectorFromArray([true, false, null], new Bool()),
      l: vectorFromArray([[1], [2], []], new List(new Field('item', new Float64()))),
    });
    const back = await fromArrow(table);
    expect(back.skipped).toEqual(['l']);
    expect(rowRecord(back, 0)).toEqual({ n: 1, d: 0, ok: 'true' });
    expect(rowRecord(back, 1)).toEqual({ n: null, d: 86_400_000, ok: 'false' });
    expect(rowRecord(back, 2)).toEqual({ n: 3, d: null, ok: null });
  });
});
