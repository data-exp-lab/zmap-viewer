import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseZmap } from '@data-exp-lab/formats';

describe('a grid written by the Python package', () => {
  // Written by src/data/__fixtures__/from-python.py; python/tests/test_grids.py checks the same values.
  it('reads with row 0 at ymin and empty nodes as NaN', () => {
    const grid = parseZmap(readFileSync('src/data/__fixtures__/from-python.zmap', 'utf8'));
    expect([grid.nx, grid.ny, grid.xmin, grid.ymin, grid.dx, grid.dy]).toEqual([4, 3, 1000, 2000, 10, 20]);
    const expected = Array.from({ length: 12 }, (_, k) => (k === 11 ? NaN : k));
    expect(Array.from(grid.values)).toEqual(expected);
  });
});
