import { describe, expect, it } from 'vitest';
import { parseDbf } from './dbf.ts';

type Field = [name: string, type: string, length: number];
const utf8 = (s: string): number[] => [...new TextEncoder().encode(s)];
/** For characters that are one byte in windows-1252 and Latin-1 alike. */
const latin1 = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));

/** A dBASE III+ file; each cell is padded with spaces to its field's length. */
function dbf(fields: Field[], rows: (string | number[])[][], deleted: number[] = [], encode = utf8): Uint8Array {
  const headerLength = 32 + 32 * fields.length + 1;
  const recordLength = 1 + fields.reduce((n, f) => n + f[2], 0);
  const out = new Uint8Array(headerLength + recordLength * rows.length + 1);
  const view = new DataView(out.buffer);
  out[0] = 3;
  view.setUint32(4, rows.length, true);
  view.setUint16(8, headerLength, true);
  view.setUint16(10, recordLength, true);
  fields.forEach(([name, type, length], k) => {
    const at = 32 + 32 * k;
    out.set(utf8(name), at);
    out[at + 11] = type.charCodeAt(0);
    out[at + 16] = length;
  });
  out[headerLength - 1] = 0x0d;
  rows.forEach((row, i) => {
    let at = headerLength + recordLength * i;
    out[at++] = deleted.includes(i) ? 0x2a : 0x20;
    row.forEach((cell, k) => {
      const length = fields[k][2];
      out.fill(0x20, at, at + length);
      out.set(typeof cell === 'string' ? encode(cell) : cell, at);
      at += length;
    });
  });
  out[out.length - 1] = 0x1a;
  return out;
}

const FIELDS: Field[] = [
  ['NAME', 'C', 12],
  ['DEPTH', 'N', 10],
  ['RATE', 'F', 12],
  ['DRILLED', 'D', 8],
  ['CORED', 'L', 1],
];

describe('parseDbf', () => {
  it('reads every type as values and as strings', () => {
    const table = parseDbf(dbf(FIELDS, [['alpha', '     123.5', '-1.25e+03', '20240229', 'T']]));
    expect(table.fields[1]).toEqual({ name: 'DEPTH', type: 'N', length: 10, decimals: 0 });
    expect(table.header).toEqual(['NAME', 'DEPTH', 'RATE', 'DRILLED', 'CORED']);
    expect(table.values).toEqual([['alpha', 123.5, -1250, '2024-02-29', 'T']]);
    expect(table.rows).toEqual([['alpha', '123.5', '-1.25e+03', '2024-02-29', 'T']]);
    expect([...table.recordNumbers]).toEqual([1]);
  });

  it('treats blanks and `*` fill as missing', () => {
    const table = parseDbf(
      dbf(FIELDS, [
        ['', '', '', '', ''],
        ['b', '**********', '************', '00000000', '?'],
      ]),
    );
    expect(table.values).toEqual([
      [null, null, null, null, null],
      ['b', null, null, null, null],
    ]);
    expect(table.rows).toEqual([
      ['', '', '', '', ''],
      ['b', '', '', '', ''],
    ]);
  });

  it('skips deleted rows and keeps record numbers', () => {
    const table = parseDbf(dbf([['ID', 'N', 3]], [['1'], ['2'], ['3']], [1]));
    expect(table.rows).toEqual([['1'], ['3']]);
    expect([...table.recordNumbers]).toEqual([1, 3]);
  });

  it('decodes UTF-8 by default and the encoding of a .cpg', () => {
    const fields: Field[] = [['NAME', 'C', 12]];
    expect(parseDbf(dbf(fields, [['Café']])).rows).toEqual([['Café']]);
    expect(parseDbf(dbf(fields, [['Café']]), { cpg: 'UTF-8\r\n' }).rows).toEqual([['Café']]);
    const legacy = dbf(fields, [['Café']], [], latin1);
    expect(parseDbf(legacy, { cpg: 'windows-1252' }).rows).toEqual([['Café']]);
    expect(parseDbf(legacy, { cpg: 'no such encoding' }).rows).toEqual([['Café']]);
  });

  it('rejects truncated files and impossible lengths', () => {
    const good = dbf([['ID', 'N', 3]], [['1']]);
    const patched = (at: number, value: number) => {
      const out = good.slice();
      out[at] = value;
      return out;
    };
    expect(() => parseDbf(good.subarray(0, 20))).toThrow(/truncated/);
    expect(() => parseDbf(good.subarray(0, good.length - 2))).toThrow(/truncated/);
    expect(() => parseDbf(patched(7, 0xff))).toThrow(/truncated/);
    expect(() => parseDbf(patched(9, 0xff))).toThrow(/header length/);
    expect(() => parseDbf(patched(8, 40))).toThrow(/run past the header/);
    expect(() => parseDbf(patched(10, 2))).toThrow(/records have 2/);
    expect(() => parseDbf(patched(48, 0))).toThrow(/no length/);
    expect(() => parseDbf(patched(32, 0x0d))).toThrow(/no fields/);
  });
});
