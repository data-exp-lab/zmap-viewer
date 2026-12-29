import { describe, expect, it } from 'vitest';
import { MAX_MEASURE_POINTS } from './document';
import { NO_MEASUREMENT, withoutLastPoint, withPoint } from './measurement';

describe('measured paths', () => {
  it('adds points at the end and takes the last one off', () => {
    const a = withPoint(NO_MEASUREMENT, [1, 2, 3], 'top');
    const b = withPoint(a, [4, 5, 6], null);
    expect(b).toEqual({ points: [[1, 2, 3], [4, 5, 6]], on: ['top', null] });
    expect(withoutLastPoint(b)).toEqual(a);
    expect(withoutLastPoint(NO_MEASUREMENT)).toEqual(NO_MEASUREMENT);
    expect(NO_MEASUREMENT).toEqual({ points: [], on: [] });
  });

  it('stops at the most points a document holds', () => {
    let m = NO_MEASUREMENT;
    for (let k = 0; k < MAX_MEASURE_POINTS + 5; k++) m = withPoint(m, [k, 0, 0], null);
    expect(m.points).toHaveLength(MAX_MEASURE_POINTS);
  });
});
