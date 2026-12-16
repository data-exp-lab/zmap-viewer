import { describe, expect, it } from 'vitest';
import { parseZmap } from './zmap';

const NULL = '0.1000000E+31';

// 3 rows x 4 columns; z = 100 * i + j at column i, row j (row 0 = ymin); node (i=2, j=1) is empty.
function syntheticZmap(eol: string): string {
  const nx = 4;
  const ny = 3;
  const tokens: string[] = [];
  for (let i = 0; i < nx; i++) {
    for (let j = ny - 1; j >= 0; j--) {
      tokens.push(i === 2 && j === 1 ? NULL : (100 * i + j).toFixed(1));
    }
  }
  const dataLines: string[] = [];
  for (let t = 0; t < tokens.length; t += 5) {
    dataLines.push(tokens.slice(t, t + 5).map((s) => s.padStart(15)).join(''));
  }
  return [
    '!',
    '! synthetic test grid',
    '! a longer comment line that is longer than the others, to vary comment lengths',
    '!',
    '@SYNTH - test, GRID, 5',
    `        15, ${NULL},    , 4, 1`,
    '         3,          4,  0.0,  300.0,  1000.0,  1400.0',
    '       0.0, 0.0, 0.0',
    '@',
    ...dataLines,
    '',
  ].join(eol);
}

describe('parseZmap (synthetic)', () => {
  const grid = parseZmap(syntheticZmap('\n'));

  it('parses the header with rows before columns', () => {
    expect(grid.name).toBe('SYNTH - test');
    expect(grid.fieldWidth).toBe(15);
    expect(grid.nullValue).toBe(1e30);
    expect(grid.ny).toBe(3);
    expect(grid.nx).toBe(4);
    expect([grid.xmin, grid.xmax, grid.ymin, grid.ymax]).toEqual([0, 300, 1000, 1400]);
    expect(grid.dx).toBe(100);
    expect(grid.dy).toBe(200);
  });

  it('reorders to row-major from the bottom-left', () => {
    expect(grid.values.length).toBe(12);
    for (let j = 0; j < grid.ny; j++) {
      for (let i = 0; i < grid.nx; i++) {
        if (i === 2 && j === 1) continue;
        expect(grid.values[j * grid.nx + i]).toBe(100 * i + j);
      }
    }
  });

  it('maps empty nodes to NaN', () => {
    expect(grid.values[1 * grid.nx + 2]).toBeNaN();
    expect(Array.from(grid.values).filter(Number.isNaN)).toHaveLength(1);
  });

  it('gives the same result for CRLF and LF input', () => {
    const crlf = parseZmap(syntheticZmap('\r\n'));
    expect(crlf).toEqual(grid);
  });

  it('rejects a short value list', () => {
    const text = syntheticZmap('\n').trimEnd().split('\n').slice(0, -1).join('\n');
    expect(() => parseZmap(text)).toThrow(/expected 12 values/);
  });
});

describe('a grid written by the Python package', () => {
  // Written by src/data/__fixtures__/from-python.py; python/tests/test_grids.py checks the same values.
  it('reads with row 0 at ymin and empty nodes as NaN', async () => {
    const { readFileSync } = await import('node:fs');
    const grid = parseZmap(readFileSync('src/data/__fixtures__/from-python.zmap', 'utf8'));
    expect([grid.nx, grid.ny, grid.xmin, grid.ymin, grid.dx, grid.dy]).toEqual([4, 3, 1000, 2000, 10, 20]);
    const expected = Array.from({ length: 12 }, (_, k) => (k === 11 ? NaN : k));
    expect(Array.from(grid.values)).toEqual(expected);
  });
});
