import { describe, expect, it } from 'vitest';
import { FetchOutlineLayer, outlineToScene } from './fetchOutline';
import type { Point2 } from '@data-exp-lab/core';

/** Scene = 3857 shifted by (100, 200). */
const transform = {
  toSceneBatch(xs: Float64Array, ys: Float64Array) {
    for (let i = 0; i < xs.length; i++) {
      xs[i] += 100;
      ys[i] += 200;
    }
  },
};

const square: Point2[] = [
  [0, 0],
  [1600, 0],
  [1600, 1600],
  [0, 1600],
];

describe('outlineToScene', () => {
  it('builds a closed, densified polyline at constant z relative to the origin', () => {
    const { points, lines } = outlineToScene(square, transform, 50, [100, 200, 10]);
    const n = points.length / 3;
    expect(n).toBeGreaterThan(square.length);
    expect(Array.from(lines)).toEqual([n + 1, ...Array.from({ length: n }, (_, i) => i), 0]);
    for (let i = 0; i < n; i++) expect(points[i * 3 + 2]).toBe(40);
    expect(Array.from(points.slice(0, 3))).toEqual([0, 0, 40]);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      expect(Math.hypot(points[j * 3] - points[i * 3], points[j * 3 + 1] - points[i * 3 + 1])).toBeLessThanOrEqual(100.001);
    }
  });

  it('is empty for degenerate rings or points that do not transform', () => {
    expect(outlineToScene([], transform, 0, [0, 0, 0]).points.length).toBe(0);
    expect(outlineToScene(square, { toSceneBatch: (xs) => xs.fill(NaN) }, 0, [0, 0, 0]).lines.length).toBe(0);
  });
});

describe('FetchOutlineLayer', () => {
  it('empties its polydata on null and shows only with an outline', () => {
    const layer = new FetchOutlineLayer('x', [1, 2, 0]);
    layer.setVisible(true);
    expect(layer.actor.getVisibility()).toBe(false);
    layer.setOutline(outlineToScene(square, transform, 5, [1, 2, 0]));
    expect(layer.actor.getVisibility()).toBe(true);
    layer.setOutline(null);
    expect(layer.actor.getMapper()?.getInputData()?.getPoints()?.getNumberOfPoints()).toBe(0);
    expect(layer.actor.getVisibility()).toBe(false);
    layer.dispose();
  });

  it('scales z about the origin', () => {
    const layer = new FetchOutlineLayer('x', [1, 2, 10]);
    layer.setZScale(3);
    expect(layer.actor.getScale()).toEqual([1, 1, 3]);
    expect(layer.actor.getPosition()).toEqual([1, 2, 30]);
    layer.dispose();
  });
});
