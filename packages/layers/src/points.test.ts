import { describe, expect, it } from 'vitest';
import { percentileRange, percentiles, pointBounds, vertexCells } from './points.ts';

describe('percentileRange', () => {
  it('trims outliers', () => {
    const values = Float32Array.from({ length: 101 }, (_, i) => i);
    values[0] = -1e6;
    values[100] = 1e6;
    expect(percentileRange(values)).toEqual([2, 98]);
  });

  it('interpolates, ignores non-finite values and leaves the input unsorted', () => {
    const values = new Float32Array([10, NaN, 0, Infinity]);
    expect(percentileRange(values, 25, 75)).toEqual([2.5, 7.5]);
    expect(values[0]).toBe(10);
  });

  it('is null without finite values', () => {
    expect(percentileRange(new Float32Array(0))).toBeNull();
    expect(percentileRange(new Float32Array([NaN]))).toBeNull();
  });
});

describe('percentiles', () => {
  it('returns the percentiles in the order asked', () => {
    const values = Float32Array.from({ length: 11 }, (_, i) => 10 - i);
    expect(percentiles(values, [90, 0, 50])).toEqual([9, 0, 5]);
  });
});

describe('pointBounds', () => {
  it('covers the finite points only', () => {
    const positions = new Float32Array([1, 2, 3, -1, 5, 0, NaN, 100, 100]);
    expect(pointBounds(positions)).toEqual([-1, 1, 2, 5, 0, 3]);
  });

  it('is inverted when empty', () => {
    expect(pointBounds(new Float32Array(0))).toEqual([
      Infinity,
      -Infinity,
      Infinity,
      -Infinity,
      Infinity,
      -Infinity,
    ]);
  });
});

describe('vertexCells', () => {
  it('makes one cell per point', () => {
    expect(Array.from(vertexCells(3))).toEqual([1, 0, 1, 1, 1, 2]);
  });
});
