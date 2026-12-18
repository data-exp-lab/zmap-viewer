import { describe, expect, it } from 'vitest';
import type { RegularGrid } from '@data-exp-lab/formats';
import { contourGrid, contourLevels, joinSegments } from './contours';

function grid(nx: number, ny: number, f: (x: number, y: number) => number): RegularGrid {
  const values = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) values[j * nx + i] = f(10 + 2 * i, 20 + 2 * j);
  return { nx, ny, xmin: 10, ymin: 20, dx: 2, dy: 2, values };
}

describe('contourLevels', () => {
  it('takes multiples of the interval strictly inside the range', () => {
    expect(contourLevels(-12, 31, 10)).toEqual([-10, 0, 10, 20, 30]);
    expect(contourLevels(0, 10, 10)).toEqual([]);
    expect(contourLevels(0, 10, 0)).toEqual([]);
    expect(() => contourLevels(0, 1e6, 1)).toThrow(/levels/);
  });
});

describe('joinSegments', () => {
  it('chains open and closed runs in order', () => {
    expect(joinSegments([[2, 3], [1, 2], [3, 4]])).toEqual([[1, 2, 3, 4]]);
    const ring = joinSegments([[1, 2], [2, 3], [3, 1]]);
    expect(ring).toHaveLength(1);
    expect(ring[0][0]).toBe(ring[0][3]);
  });
});

describe('contourGrid', () => {
  it('traces a plane as one straight line across the grid', () => {
    // z = x: the 15 contour is the line x = 15, from y = 20 to y = 28.
    const [c] = contourGrid(grid(6, 5, (x) => x), [15]);
    expect(c.level).toBe(15);
    expect(c.lines).toHaveLength(1);
    const line = c.lines[0];
    expect(line).toHaveLength(5);
    for (const [x] of line) expect(x).toBeCloseTo(15);
    expect(line.map(([, y]) => y).sort((a, b) => a - b)).toEqual([20, 22, 24, 26, 28]);
  });

  it('closes a ring around a peak', () => {
    const [c] = contourGrid(grid(11, 11, (x, y) => 100 - (x - 20) ** 2 - (y - 30) ** 2), [80]);
    expect(c.lines).toHaveLength(1);
    const ring = c.lines[0];
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    for (const [x, y] of ring) expect(Math.hypot(x - 20, y - 30)).toBeGreaterThan(4);
  });

  it('draws nothing in cells with an empty node, and never a NaN', () => {
    const g = grid(6, 5, (x) => x);
    g.values[2 * 6 + 2] = NaN; // node (2, 2) at x = 14, y = 24
    const [c] = contourGrid(g, [15]);
    const pts = c.lines.flat();
    expect(pts.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))).toBe(true);
    // The x = 15 line runs through cells i = 2, which touch the empty node for j = 1 and 2: it breaks there.
    expect(c.lines).toHaveLength(2);
    expect(pts.some(([, y]) => y > 22 && y < 26)).toBe(false);
  });
});
