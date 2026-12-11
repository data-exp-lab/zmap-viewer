/** Compressed download sizes measured per EPT project, to estimate later fetches. Main thread, in memory only. */

const totals = new Map<string, { bytes: number; points: number }>();

/** Adds a fetch of `points` points (hierarchy counts) in `bytes` compressed bytes from the project at `eptUrl`. */
export function recordTransfer(eptUrl: string, bytes: number, points: number): void {
  if (!(points > 0) || !(bytes >= 0)) return;
  const total = totals.get(eptUrl) ?? { bytes: 0, points: 0 };
  totals.set(eptUrl, { bytes: total.bytes + bytes, points: total.points + points });
}

export function measuredBytesPerPoint(eptUrl: string): number | undefined {
  const total = totals.get(eptUrl);
  return total && total.bytes / total.points;
}

export function clearMeasuredSizes(): void {
  totals.clear();
}
