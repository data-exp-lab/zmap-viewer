import { describe, expect, it } from 'vitest';
import type { Vec3 } from '@data-exp-lab/core';
import { lineTriangle } from './pick.ts';

const a: Vec3 = [0, 0, 10];
const b: Vec3 = [10, 0, 20];
const c: Vec3 = [0, 10, 10];

describe('lineTriangle', () => {
  it('places the hit exactly, from either side', () => {
    const down = lineTriangle([2, 3, 100], [2, 3, 0], a, b, c);
    expect(down?.point[2]).toBeCloseTo(12);
    expect(down?.t).toBeCloseTo(0.88);
    expect(lineTriangle([2, 3, -100], [2, 3, 0], a, b, c)?.point[2]).toBeCloseTo(12);
  });

  it('counts edges as hits and misses outside or parallel', () => {
    expect(lineTriangle([5, 5, 100], [5, 5, 0], a, b, c)?.point[2]).toBeCloseTo(15);
    expect(lineTriangle([8, 8, 100], [8, 8, 0], a, b, c)).toBeNull();
    expect(lineTriangle([0, 5, 10], [10, 5, 10], a, [10, 0, 10], c)).toBeNull();
  });
});
