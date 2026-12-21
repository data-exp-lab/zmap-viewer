import { describe, expect, it } from 'vitest';
import { parseEsriAscii, parseSurfer } from './asciiGrids.ts';
import { sniffGridFormat } from './readers.ts';

// A 3 x 2 grid (columns i, rows j from the bottom) with z = 10 * i + j and node (1, 1) empty.
const z = (i: number, j: number): number => 10 * i + j;
const expected = [z(0, 0), z(1, 0), z(2, 0), z(0, 1), NaN, z(2, 1)];

describe('parseEsriAscii', () => {
  const body = ['0 -9999 21', '0 10 20'].join('\n');

  it('reads corner-registered grids: nodes at cell centers, rows from the top', () => {
    const g = parseEsriAscii(`ncols 3\nnrows 2\nxllcorner 100\nyllcorner 200\ncellsize 10\nNODATA_value -9999\n${body.replace(/^0 /, '1 ')}\n`);
    expect([g.nx, g.ny, g.xmin, g.ymin, g.dx, g.dy]).toEqual([3, 2, 105, 205, 10, 10]);
    expect(Array.from(g.values)).toEqual([0, 10, 20, 1, NaN, 21]);
  });

  it('reads center-registered grids and GDAL dx/dy, in any case', () => {
    const g = parseEsriAscii(`NCOLS 3\r\nNROWS 2\r\nXLLCENTER 0\r\nYLLCENTER 0\r\nDX 5\r\nDY 2\r\nnodata_value -9999\r\n1 -9999 21\r\n0 10 20\r\n`);
    expect([g.xmin, g.ymin, g.dx, g.dy]).toEqual([0, 0, 5, 2]);
    expect(Array.from(g.values)).toEqual(expected);
  });

  it('refuses short or incomplete files', () => {
    expect(() => parseEsriAscii('ncols 3\nnrows 2\nxllcorner 0\nyllcorner 0\ncellsize 1\n1 2 3\n')).toThrow(/expected 6 values/);
    expect(() => parseEsriAscii('ncols 3\nnrows 2\ncellsize 1\n1 2 3 4 5 6\n')).toThrow(/xllcorner/);
    expect(() => parseEsriAscii('ncols 3\nnrows 2\nxllcorner 0\nyllcorner 0\ncellsize 0\n1 2 3 4 5 6\n')).toThrow(/positive/);
  });
});

function surferText(): string {
  return ['DSAA', '3 2', '0 20', '0 1', '0 21', `${z(0, 0)} ${z(1, 0)} ${z(2, 0)}`, `${z(0, 1)} 1.70141e38 ${z(2, 1)}`, ''].join('\n');
}

function surfer6(): ArrayBuffer {
  const b = new ArrayBuffer(56 + 4 * 6);
  const v = new DataView(b);
  'DSBB'.split('').forEach((c, k) => v.setUint8(k, c.charCodeAt(0)));
  v.setInt16(4, 3, true);
  v.setInt16(6, 2, true);
  [0, 20, 0, 1, 0, 21].forEach((x, k) => v.setFloat64(8 + 8 * k, x, true));
  expected.forEach((x, k) => v.setFloat32(56 + 4 * k, Number.isNaN(x) ? 1.70141e38 : x, true));
  return b;
}

function surfer7(): ArrayBuffer {
  const b = new ArrayBuffer(12 + 80 + 8 + 8 * 6);
  const v = new DataView(b);
  const tag = (o: number, t: string): void => t.split('').forEach((c, k) => v.setUint8(o + k, c.charCodeAt(0)));
  tag(0, 'DSRB');
  v.setInt32(4, 4, true);
  v.setInt32(8, 2, true);
  tag(12, 'GRID');
  v.setInt32(16, 72, true);
  v.setInt32(20, 2, true); // rows
  v.setInt32(24, 3, true); // columns
  [0, 0, 10, 1, 0, 21, 0, 1.70141e38].forEach((x, k) => v.setFloat64(28 + 8 * k, x, true));
  tag(92, 'DATA');
  v.setInt32(96, 48, true);
  expected.forEach((x, k) => v.setFloat64(100 + 8 * k, Number.isNaN(x) ? 1.70141e38 : x, true));
  return b;
}

describe('parseSurfer', () => {
  it.each([
    ['text', () => new TextEncoder().encode(surferText()).buffer as ArrayBuffer],
    ['Surfer 6 binary', surfer6],
    ['Surfer 7 binary', surfer7],
  ])('reads %s, node-registered, with blanks empty', (_, make) => {
    const g = parseSurfer(make());
    expect([g.nx, g.ny, g.xmin, g.ymin, g.dx, g.dy]).toEqual([3, 2, 0, 0, 10, 1]);
    expect(Array.from(g.values)).toEqual(expected);
  });

  it('refuses other files', () => {
    expect(() => parseSurfer(new TextEncoder().encode('hello').buffer as ArrayBuffer)).toThrow(/not a Surfer grid/);
  });
});

describe('sniffGridFormat', () => {
  const enc = (t: string): Uint8Array => new TextEncoder().encode(t);
  it.each([
    [new Uint8Array([0x49, 0x49, 42, 0, 8, 0]), 'geotiff'],
    [new Uint8Array([0x4d, 0x4d, 0, 42]), 'geotiff'],
    [new Uint8Array([0x49, 0x49, 43, 0]), 'geotiff'],
    [enc('DSAA\n3 2\n'), 'surfer'],
    [new Uint8Array(surfer7()), 'surfer'],
    [enc('  ncols 3\nnrows 2\n'), 'esri-ascii'],
    [enc('! comment\n@GRID, GRID, 5\n'), 'zmap'],
    [enc('a,b\n1,2\n'), null],
    [new Uint8Array(0), null],
  ])('%#', (head, want) => {
    expect(sniffGridFormat(head)).toBe(want);
  });
});
