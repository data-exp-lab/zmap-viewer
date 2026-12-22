/**
 * Where a hole's path is in the scene: its stations with `east` and `north` turned into scene x and
 * y, and `down` still in feet below the collar.
 */
import type { Hole, HoleStation } from '@data-exp-lab/formats';
import { gridUnitMeters, type SceneTransform } from '@data-exp-lab/geo';

const METERS_PER_FOOT = 0.3048;

/** Turns x, y in a CRS into lon, lat in place. */
export type Projector = (crs: string) => (x: Float64Array, y: Float64Array) => void;

/**
 * The offsets of a hole read from projected x and y are along the grid of `crs`, so they are added
 * there and each station projected; otherwise they are along the scene's grid. `collar` is the
 * collar's scene x/y. Throws when a station cannot be placed.
 */
export function holeScenePath(
  hole: Pick<Hole, 'id' | 'path' | 'xy'>,
  collar: readonly [number, number],
  crs: string | null,
  transform: Pick<SceneTransform, 'lonLatToScene' | 'linearUnitMeters'>,
  projector: Projector,
): HoleStation[] {
  const [x, y] = collar;
  const { path, xy } = hole;
  if (!path) {
    return [
      { depth: 0, east: x, north: y, down: 0 },
      { depth: 1, east: x, north: y, down: 1 },
    ];
  }
  const unit = xy && crs ? gridUnitMeters(crs) : null;
  if (unit === null) {
    const scale = METERS_PER_FOOT / transform.linearUnitMeters;
    return path.map((s) => ({ depth: s.depth, east: x + s.east * scale, north: y + s.north * scale, down: s.down }));
  }
  const scale = METERS_PER_FOOT / unit;
  const xs = Float64Array.from(path, (s) => xy![0] + s.east * scale);
  const ys = Float64Array.from(path, (s) => xy![1] + s.north * scale);
  projector(crs!)(xs, ys);
  return path.map((s, k) => {
    const [east, north] = k === 0 ? [x, y] : transform.lonLatToScene(xs[k], ys[k]);
    if (!Number.isFinite(east) || !Number.isFinite(north)) throw new Error(`hole ${hole.id} leaves the coordinate system`);
    return { depth: s.depth, east, north, down: s.down };
  });
}
