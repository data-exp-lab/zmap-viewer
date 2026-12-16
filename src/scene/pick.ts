/**
 * Picking: from a pixel to the surface under it, by ray-marching the height field the way the scene
 * triangulates it. Pure maths, so it is tested in Node; SceneEngine.pick applies it to the scene.
 */
import { sampleGrid, type RegularGrid } from '../data/grid';
import type { CameraState } from '../model/camera';

export type Vec3 = [number, number, number];

/** A ray in scene coordinates: x and y in the CRS unit, z in feet (vertical exaggeration removed). */
export interface Ray {
  origin: Vec3;
  dir: Vec3;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => {
  const n = Math.hypot(...a);
  return [a[0] / n, a[1] / n, a[2] / n];
};

/**
 * The ray through pixel (px, py) of a viewport `width` x `height`, measured from its top-left corner,
 * for a world camera (as vtk.js has it, with the vertical view angle). `zScale` is the vertical
 * exaggeration the scene draws with.
 */
export function viewRay(camera: CameraState, width: number, height: number, px: number, py: number, zScale: number): Ray {
  const f = unit(sub(camera.focalPoint, camera.position));
  const r = unit(cross(f, camera.viewUp));
  const u = cross(r, f);
  const nx = (2 * px) / width - 1;
  const ny = 1 - (2 * py) / height;
  const aspect = width / height;
  let origin: Vec3;
  let dir: Vec3;
  if (camera.parallel) {
    const s = camera.parallelScale;
    origin = [0, 1, 2].map((k) => camera.position[k] + nx * s * aspect * r[k] + ny * s * u[k]) as Vec3;
    dir = f;
  } else {
    const t = Math.tan((camera.viewAngle * Math.PI) / 360);
    origin = [...camera.position];
    dir = [0, 1, 2].map((k) => f[k] + nx * t * aspect * r[k] + ny * t * u[k]) as Vec3;
  }
  return { origin: [origin[0], origin[1], origin[2] / zScale], dir: [dir[0], dir[1], dir[2] / zScale] };
}

export interface GridHit {
  /** Ray parameter: the hit is at origin + t * dir. */
  t: number;
  x: number;
  y: number;
  z: number;
  /** The grid node nearest the hit. */
  i: number;
  j: number;
}

/** Where the ray first crosses the surface, or null. Steps of half a grid cell, then bisection. */
export function intersectGrid(grid: RegularGrid, ray: Ray): GridHit | null {
  const { origin: o, dir: d } = ray;
  const at = (t: number) => {
    const x = o[0] + t * d[0];
    const y = o[1] + t * d[1];
    const s = sampleGrid(grid, x, y);
    return s && { x, y, h: o[2] + t * d[2] - s.z, s };
  };
  // The part of the ray above the grid's extent, t >= 0.
  const [x0, x1, y0, y1] = [grid.xmin, grid.xmin + (grid.nx - 1) * grid.dx, grid.ymin, grid.ymin + (grid.ny - 1) * grid.dy];
  let t0 = 0;
  let t1 = Infinity;
  for (const [p, lo, hi] of [[0, x0, x1], [1, y0, y1]] as const) {
    if (d[p] === 0) {
      if (o[p] < lo || o[p] > hi) return null;
    } else {
      const a = (lo - o[p]) / d[p];
      const b = (hi - o[p]) / d[p];
      t0 = Math.max(t0, Math.min(a, b));
      t1 = Math.min(t1, Math.max(a, b));
    }
  }
  const hit = (t: number): GridHit | null => {
    const p = at(t);
    if (!p) return null;
    const i = Math.round((p.x - grid.xmin) / grid.dx);
    const j = Math.round((p.y - grid.ymin) / grid.dy);
    return { t, x: p.x, y: p.y, z: p.s.z, i, j };
  };
  if (!Number.isFinite(t1)) {
    // Straight down (or up) over the grid: one sample.
    const p = at(t0);
    if (!p || d[2] === 0) return null;
    const t = t0 + -p.h / d[2];
    return t >= 0 ? hit(t) : null;
  }
  if (t0 > t1) return null;
  const step = (0.5 * Math.min(grid.dx, grid.dy)) / Math.hypot(d[0], d[1]);
  let prevT = t0;
  let prev = at(t0);
  for (let t = t0 + step; prevT < t1; t = Math.min(t + step, t1)) {
    const cur = at(t);
    if (prev && cur && Math.sign(prev.h) !== Math.sign(cur.h)) {
      let [a, b, ha] = [prevT, t, prev.h];
      for (let k = 0; k < 40; k++) {
        const m = (a + b) / 2;
        const pm = at(m);
        if (!pm) break;
        if (Math.sign(pm.h) === Math.sign(ha)) [a, ha] = [m, pm.h];
        else b = m;
      }
      return hit((a + b) / 2);
    }
    if (prev && !cur && prev.h === 0) return hit(prevT);
    [prevT, prev] = [t, cur];
    if (t === t1) break;
  }
  return null;
}
