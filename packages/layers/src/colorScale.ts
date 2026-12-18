
export type Range = [number, number];

/** One color scale in the scene: a remote layer, or all ZMAP surfaces, which share one LUT. */
export interface ScaleMember {
  /** The range it colors by when not sharing. */
  own: Range | null;
  /** What it adds to the shared range; null when it does not take part (hidden, no data, not colored by elevation). */
  contributes: Range | null;
}

/**
 * The range each member colors by, in the order given. With `shared` and at least two members
 * taking part, those members use the range covering all their contributions; every other member
 * uses its own.
 */
export function colorRanges(members: readonly ScaleMember[], shared: boolean): (Range | null)[] {
  const taking = members.filter((m) => m.contributes !== null);
  const union = shared && taking.length > 1 ? unionRange(taking.map((m) => m.contributes)) : null;
  return members.map((m) => (union && m.contributes ? union : m.own));
}

/** The smallest range covering every given range, or null if there are none. */
export function unionRange(ranges: readonly ([number, number] | null)[]): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const r of ranges) {
    if (!r) continue;
    lo = Math.min(lo, r[0]);
    hi = Math.max(hi, r[1]);
  }
  return lo <= hi ? [lo, hi] : null;
}

export function formatFeet(z: number): string {
  return `${Math.round(z).toLocaleString()} ft`;
}
