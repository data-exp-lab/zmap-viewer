/** Picking thin things (holes drawn as lines) on screen: the segment nearest a pixel. */

/** A segment on screen, in pixels, with what it stands for. */
export interface ScreenSegment {
  id: string;
  a: [number, number];
  b: [number, number];
  /** Distance from the camera, to prefer the nearer of two segments equally close on screen. */
  depth: number;
}

/** Distance from (px, py) to the segment ab. */
export function segmentDistance(px: number, py: number, a: readonly [number, number], b: readonly [number, number]): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / len2));
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
}

/** The id of the segment within `tolerance` pixels of (px, py), nearest first, then nearest the camera. */
export function nearestSegment(px: number, py: number, segments: Iterable<ScreenSegment>, tolerance: number): string | null {
  let best: ScreenSegment | null = null;
  let bestDistance = Infinity;
  for (const s of segments) {
    const d = segmentDistance(px, py, s.a, s.b);
    if (d > tolerance) continue;
    // Within a pixel, the nearer to the camera wins.
    if (d < bestDistance - 1 || (Math.abs(d - bestDistance) <= 1 && best && s.depth < best.depth)) {
      best = s;
      bestDistance = Math.min(d, bestDistance);
    }
  }
  return best?.id ?? null;
}
