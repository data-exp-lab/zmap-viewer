/** Changes to the document's measured path. */
import { MAX_MEASURE_POINTS, type Measurement } from './document';

export const NO_MEASUREMENT: Measurement = { points: [], on: [] };

/** The path with a point added at its end; unchanged when it is full. */
export function withPoint(m: Measurement, at: readonly [number, number, number], on: string | null): Measurement {
  if (m.points.length >= MAX_MEASURE_POINTS) return m;
  return { points: [...m.points, [at[0], at[1], at[2]]], on: [...m.on, on] };
}

/** The path without its last point. */
export function withoutLastPoint(m: Measurement): Measurement {
  return { points: m.points.slice(0, -1), on: m.on.slice(0, -1) };
}
