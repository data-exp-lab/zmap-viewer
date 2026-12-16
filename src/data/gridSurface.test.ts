import { describe, expect, it } from 'vitest';
import { MAX_SURFACE_NODES, surfaceFromGrid } from './gridSurface';

const meta = { id: 'new', label: 'New', color: '#abcdef' };
const grid = { nx: 2, ny: 2, xmin: 10, ymin: 20, dx: 5, dy: 5 };

describe('surfaceFromGrid', () => {
  it('keeps the array it is given, with non-finite values made empty', () => {
    const values = Float32Array.of(1, Infinity, 3, NaN);
    const s = surfaceFromGrid(meta, grid, values);
    expect(s.grid.values).toBe(values);
    expect([s.zmin, s.zmax, s.nullCount, s.grid.xmax, s.grid.ymax]).toEqual([1, 3, 2, 15, 25]);
  });

  it.each([
    [{ ...meta, id: '../x' }, grid, 4, /id/],
    [{ ...meta, color: 'red' }, grid, 4, /color/],
    [meta, { ...grid, dx: 0 }, 4, /positive/],
    [meta, { ...grid, nx: 1.5 }, 4, /integers/],
    [meta, { ...grid, nx: MAX_SURFACE_NODES, ny: 2 }, 4, /more than/],
    [meta, grid, 3, /expected 4/],
  ])('refuses bad input', (m, g, n, message) => {
    expect(() => surfaceFromGrid(m, g, new Float32Array(n).fill(1))).toThrow(message);
  });

  it('refuses a surface with every node empty', () => {
    expect(() => surfaceFromGrid(meta, grid, new Float32Array(4).fill(NaN))).toThrow(/empty/);
  });
});
