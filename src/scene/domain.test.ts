import { describe, expect, it } from 'vitest';
import type { Bounds } from '@data-exp-lab/core';
import { dataDomain } from './domain';

const points: Bounds = [0, 1000, 0, 2000, -500, -100];
const holes = [
  { x: 1500, y: 100, collar: 600, depth: 2000 },
  { x: -200, y: 300, collar: 550, depth: 100 },
];

describe('dataDomain', () => {
  it('frames points alone, over every entry', () => {
    expect(dataDomain([{ bounds: points }], [])).toEqual(points);
    expect(dataDomain([{ bounds: points }, { bounds: [-10, 10, 0, 10, 0, 50] }], [])).toEqual([-10, 1000, 0, 2000, -500, 50]);
  });

  it('frames holes alone, from their collars down to total depth', () => {
    expect(dataDomain([], holes)).toEqual([-200, 1500, 100, 300, -1400, 600]);
  });

  it('frames points and holes together', () => {
    expect(dataDomain([{ bounds: points }], holes)).toEqual([-200, 1500, 0, 2000, -1400, 600]);
  });

  it('leaves out entries with frame false', () => {
    const deep: Bounds = [-9000, 9000, -9000, 9000, -90000, -80000];
    expect(dataDomain([{ bounds: points }, { frame: false, bounds: deep }], [])).toEqual(points);
    expect(dataDomain([{ frame: false, bounds: deep }], [])).toBeNull();
  });

  it('is null with no data, and skips bounds that are not numbers', () => {
    expect(dataDomain([], [])).toBeNull();
    expect(dataDomain([{ bounds: null }, { bounds: [NaN, 1, 0, 1, 0, 1] }], [{ x: NaN, y: 0, collar: 0, depth: 1 }])).toBeNull();
  });

  it('gives a lone point or a line of data some size', () => {
    expect(dataDomain([{ bounds: [5, 5, 7, 7, -3, -3] }], [])).toEqual([-495, 505, -493, 507, -3.5, -2.5]);
    expect(dataDomain([{ bounds: [0, 0, 0, 200, 0, 10] }], [])).toEqual([-10, 10, 0, 200, 0, 10]);
  });
});
