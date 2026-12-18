import { describe, expect, it } from 'vitest';
import { SCENE_CENTER, SYNTHETIC_PRJ } from '../../../scripts/lib/synthetic.ts';
import { createSceneTransform } from '@data-exp-lab/geo';
import { type DrapedLines, type DrapeGrid, drapeLines, flatDrapeTarget, type Line2, projectLines } from '@data-exp-lab/layers';

function grid(nx: number, ny: number, xmin: number, ymin: number, d: number, f: (x: number, y: number) => number): DrapeGrid {
  const values = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) values[j * nx + i] = f(xmin + i * d, ymin + j * d);
  return { nx, ny, xmin, ymin, dx: d, dy: d, values };
}

/** Each polyline as a list of xyz points. */
function polylines({ points, lines }: DrapedLines): [number, number, number][][] {
  const out: [number, number, number][][] = [];
  for (let k = 0; k < lines.length; ) {
    const n = lines[k++];
    const line: [number, number, number][] = [];
    for (let i = 0; i < n; i++, k++) {
      const p = lines[k];
      line.push([points[3 * p], points[3 * p + 1], points[3 * p + 2]]);
    }
    out.push(line);
  }
  return out;
}

const plane = (x: number, y: number): number => 0.5 * x - 0.25 * y + 100;

describe('drapeLines', () => {
  it('gives exact z on a planar grid', () => {
    const g = grid(6, 5, 0, 0, 10, plane);
    const result = polylines(drapeLines([[[1, 2], [47, 33]]], g));
    expect(result).toHaveLength(1);
    expect(result[0].length).toBeGreaterThan(2);
    for (const [x, y, z] of result[0]) expect(z).toBeCloseTo(plane(x, y), 3);
  });

  it('subtracts the origin', () => {
    const g = grid(3, 3, 1000, 2000, 10, plane);
    const [line] = polylines(drapeLines([[[1001, 2001], [1019, 2019]]], g, { origin: [1000, 2000, 100] }));
    for (const [x, y, z] of line) expect(z).toBeCloseTo(plane(x + 1000, y + 2000) - 100, 3);
    expect(line[0][0]).toBeCloseTo(1, 5);
  });

  it('keeps segments within the densify limit', () => {
    const g = grid(5, 5, 0, 0, 10, plane);
    for (const maxSegment of [undefined, 1.5]) {
      const limit = maxSegment ?? 5;
      const [line] = polylines(drapeLines([[[0.5, 0.5], [39.5, 21]]], g, { maxSegment }));
      for (let i = 1; i < line.length; i++) {
        const len = Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
        expect(len).toBeLessThanOrEqual(limit + 1e-9);
      }
    }
  });

  it('follows the drawn triangles, not a chord through them', () => {
    // A single peak node: the surface is a pyramid of triangles.
    const g = grid(3, 3, 0, 0, 10, (x, y) => (x === 10 && y === 10 ? 50 : 0));
    const [line] = polylines(drapeLines([[[0, 10], [20, 10]]], g));
    const peak = line.find(([x]) => Math.abs(x - 10) < 1e-6);
    expect(peak?.[2]).toBeCloseTo(50, 5);
  });

  it('splits a line at a cell with a null node and puts no vertex inside it', () => {
    const g = grid(6, 3, 0, 0, 10, plane);
    // Null node (2, 1) blanks cells (1..2, 0..1).
    g.values[1 * 6 + 2] = NaN;
    const result = polylines(drapeLines([[[1, 5], [49, 5]]], g));
    expect(result).toHaveLength(2);
    for (const line of result) {
      for (const [x, y] of line) expect(x > 10 && x < 30 && y > 0 && y < 10).toBe(false);
    }
    expect(result[0].at(-1)?.[0]).toBeCloseTo(10, 6);
    expect(result[1][0][0]).toBeCloseTo(30, 6);
  });

  it('splits a line that only clips the corner of a null cell', () => {
    const g = grid(4, 4, 0, 0, 10, plane);
    // The corner node blanks only cell (2, 2), x and y in 20..30.
    g.values[3 * 4 + 3] = NaN;
    // x + y = 40.5 crosses that cell only within 0.5 of its (20, 20) corner.
    const result = polylines(drapeLines([[[10.5, 30], [30, 10.5]]], g));
    expect(result).toHaveLength(2);
    for (const line of result) for (const [x, y] of line) expect(x > 20 && y > 20).toBe(false);
  });

  it('clips a line at the grid edge and drops one wholly outside', () => {
    const g = grid(5, 5, 0, 0, 10, plane);
    const [line] = polylines(drapeLines([[[-20, 15], [20, 15]]], g));
    expect(line[0][0]).toBeCloseTo(0, 6);
    expect(line[0][1]).toBeCloseTo(15, 6);
    for (const [x] of line) expect(x).toBeGreaterThanOrEqual(-1e-6);

    const outside = drapeLines([[[-20, -5], [100, -5]], [[50, 0], [60, 40]]], g);
    expect(outside.points.length).toBe(0);
    expect(outside.lines.length).toBe(0);
  });

  it('splits a line that leaves the grid and comes back', () => {
    const g = grid(5, 5, 0, 0, 10, plane);
    const result = polylines(drapeLines([[[5, 5], [5, 60], [35, 60], [35, 5]]], g));
    expect(result).toHaveLength(2);
  });
});

describe('flatDrapeTarget', () => {
  const a = grid(3, 3, 0, 0, 10, () => 5);
  const b = grid(4, 2, 15, -30, 20, () => 7);

  it('covers every grid at the highest elevation', () => {
    const flat = flatDrapeTarget([
      { grid: a, zmax: 5 },
      { grid: b, zmax: 80 },
    ]);
    expect(flat).not.toBeNull();
    const g = flat!.grid;
    expect([g.xmin, g.xmin + g.dx, g.ymin, g.ymin + g.dy]).toEqual([0, 75, -30, 20]);
    expect(Array.from(g.values)).toEqual([80, 80, 80, 80]);
  });

  it('drapes a line across the whole extent at constant z without densifying', () => {
    const flat = flatDrapeTarget([
      { grid: a, zmax: 5 },
      { grid: b, zmax: 80 },
    ])!;
    const result = polylines(drapeLines([[[-10, 0], [100, 0]]], flat.grid, { maxSegment: flat.maxSegment }));
    expect(result).toHaveLength(1);
    const [line] = result;
    expect(line[0][0]).toBeCloseTo(0, 6);
    expect(line.at(-1)?.[0]).toBeCloseTo(75, 6);
    expect(line.length).toBeLessThanOrEqual(3);
    for (const [, , z] of line) expect(z).toBe(80);
  });

  it('rises to minTop when that is above the surfaces, and ignores it otherwise', () => {
    const surfaces = [{ grid: a, zmax: 5 }];
    expect(Array.from(flatDrapeTarget(surfaces, 120)!.grid.values)).toEqual([120, 120, 120, 120]);
    expect(Array.from(flatDrapeTarget(surfaces, 2)!.grid.values)).toEqual([5, 5, 5, 5]);
    expect(Array.from(flatDrapeTarget(surfaces, null)!.grid.values)).toEqual([5, 5, 5, 5]);
    expect(Array.from(flatDrapeTarget(surfaces, -Infinity)!.grid.values)).toEqual([5, 5, 5, 5]);
  });

  it('is null without surfaces', () => {
    expect(flatDrapeTarget([])).toBeNull();
    expect(flatDrapeTarget([], 100)).toBeNull();
  });
});

describe('projectLines', () => {
  it('splits a line where the transform gives NaN', () => {
    const transform = {
      lonLatToSceneBatch(xs: Float64Array, ys: Float64Array) {
        for (let i = 0; i < xs.length; i++) {
          if (xs[i] === 99) {
            xs[i] = NaN;
            ys[i] = NaN;
          } else {
            xs[i] *= 10;
            ys[i] *= 10;
          }
        }
      },
    };
    const lines: Line2[] = [
      [[1, 1], [2, 2], [99, 0], [3, 3], [4, 4]],
      [[5, 5], [99, 0]],
    ];
    expect(projectLines(lines, transform)).toEqual([
      [[10, 10], [20, 20]],
      [[30, 30], [40, 40]],
    ]);
  });

  it('puts a line through the synthetic centre inside a grid around it', async () => {
    const transform = await createSceneTransform(SYNTHETIC_PRJ);
    const [cx, cy] = transform.lonLatToScene(...SCENE_CENTER);
    const spacing = 1000;
    const g = grid(21, 21, cx - 10 * spacing, cy - 10 * spacing, spacing, () => 0);
    const [lon, lat] = SCENE_CENTER;
    const projected = projectLines([[[lon - 0.01, lat - 0.01], [lon + 0.01, lat + 0.01]]], transform);
    const [line] = polylines(drapeLines(projected, g));
    expect(line.length).toBeGreaterThan(2);
    for (const [x, y] of line) {
      expect(x).toBeGreaterThanOrEqual(g.xmin);
      expect(x).toBeLessThanOrEqual(g.xmin + 20 * spacing);
      expect(y).toBeGreaterThanOrEqual(g.ymin);
      expect(y).toBeLessThanOrEqual(g.ymin + 20 * spacing);
    }
  });
});
