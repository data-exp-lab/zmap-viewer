import { describe, expect, it } from 'vitest';
import { nearestSegment, segmentDistance } from './pickSegments.ts';

describe('segment picking', () => {
  it('measures to the segment, not the line through it', () => {
    expect(segmentDistance(5, 3, [0, 0], [10, 0])).toBe(3);
    expect(segmentDistance(13, 4, [0, 0], [10, 0])).toBe(5);
    expect(segmentDistance(3, 4, [0, 0], [0, 0])).toBe(5);
  });

  it('picks the nearest segment within the tolerance, the nearer to the camera on a tie', () => {
    const segs = [
      { id: 'far', a: [10, 0], b: [10, 100], depth: 50 },
      { id: 'near', a: [10.5, 0], b: [10.5, 100], depth: 5 },
      { id: 'other', a: [30, 0], b: [30, 100], depth: 1 },
    ] as const;
    expect(nearestSegment(12, 50, segs.map((s) => ({ ...s, a: [...s.a] as [number, number], b: [...s.b] as [number, number] })), 6)).toBe('near');
    expect(nearestSegment(20, 50, segs.map((s) => ({ ...s, a: [...s.a] as [number, number], b: [...s.b] as [number, number] })), 6)).toBeNull();
  });
});
