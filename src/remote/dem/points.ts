/** Turns a decoded DEM grid into points in scene coordinates. */
import type { SceneTransform } from '@data-exp-lab/geo';
import type { Vec3 } from '../../scene/layers';
import type { PointCloudData } from '../../scene/pointCloud';
import type { DemGrid } from './fetch';

/** One point per pixel center, skipping NaN pixels and points that cannot be transformed. */
export function demGridToPoints(
  grid: DemGrid,
  transform: Pick<SceneTransform, 'toSceneBatch'>,
  origin: Vec3,
): PointCloudData {
  const { width, height, x0, y0, dx, dy, values } = grid;
  let count = 0;
  for (const v of values) if (!Number.isNaN(v)) count++;

  const xs = new Float64Array(count);
  const ys = new Float64Array(count);
  const elevations = new Float32Array(count);
  let n = 0;
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const v = values[j * width + i];
      if (Number.isNaN(v)) continue;
      xs[n] = x0 + (i + 0.5) * dx;
      ys[n] = y0 - (j + 0.5) * dy;
      elevations[n] = v;
      n++;
    }
  }
  transform.toSceneBatch(xs, ys);

  const positions = new Float32Array(3 * count);
  let kept = 0;
  for (let k = 0; k < count; k++) {
    if (!Number.isFinite(xs[k]) || !Number.isFinite(ys[k])) continue;
    positions[3 * kept] = xs[k] - origin[0];
    positions[3 * kept + 1] = ys[k] - origin[1];
    positions[3 * kept + 2] = elevations[k] - origin[2];
    elevations[kept] = elevations[k];
    kept++;
  }
  return {
    positions: positions.subarray(0, 3 * kept),
    origin: [...origin],
    elevations: elevations.subarray(0, kept),
  };
}
