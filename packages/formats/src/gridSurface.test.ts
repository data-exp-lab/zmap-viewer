import { describe, expect, it } from 'vitest';
import { checkedGrid, MAX_SURFACE_NODES } from './gridSurface.ts';

const grid = { nx: 2, ny: 2, xmin: 10, ymin: 20, dx: 5, dy: 5 };

describe('checkedGrid', () => {
  it('keeps the array it is given, with non-finite values made empty', () => {
    const values = Float32Array.of(1, Infinity, 3, NaN);
    const g = checkedGrid('layer x', grid, values);
    expect(g.values).toBe(values);
    expect(Array.from(g.values)).toEqual([1, NaN, 3, NaN]);
    expect(g).toMatchObject(grid);
  });

  it.each([
    [{ ...grid, dx: 0 }, 4, /positive/],
    [{ ...grid, nx: 1.5 }, 4, /integers/],
    [{ ...grid, nx: MAX_SURFACE_NODES, ny: 2 }, 4, /more than/],
    [grid, 3, /expected 4/],
  ])('refuses bad input', (g, n, message) => {
    expect(() => checkedGrid('layer x', g, new Float32Array(n).fill(1))).toThrow(message);
  });

  it('refuses a grid with every node empty', () => {
    expect(() => checkedGrid('layer x', grid, new Float32Array(4).fill(NaN))).toThrow(/empty/);
  });
});
