import { afterEach, describe, expect, it } from 'vitest';
import { clearMeasuredSizes, measuredBytesPerPoint, recordTransfer } from './sizes.ts';

afterEach(clearMeasuredSizes);

describe('measured sizes', () => {
  it('averages over every fetch of a project', () => {
    expect(measuredBytesPerPoint('a')).toBeUndefined();
    recordTransfer('a', 300, 100);
    recordTransfer('a', 100, 100);
    recordTransfer('b', 50, 10);
    expect(measuredBytesPerPoint('a')).toBe(2);
    expect(measuredBytesPerPoint('b')).toBe(5);
  });

  it('ignores fetches without points', () => {
    recordTransfer('a', 300, 0);
    expect(measuredBytesPerPoint('a')).toBeUndefined();
  });
});
