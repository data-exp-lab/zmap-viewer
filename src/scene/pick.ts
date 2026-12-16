/**
 * The exact hit once vtk.js's hardware selector has said which triangle is drawn under a pixel
 * (see SceneEngine.pick): the selector's depth is too coarse to place the point itself.
 */
export type Vec3 = [number, number, number];

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Where the line through `p0` and `p1` meets triangle (a, b, c), as the point and its parameter
 * (0 at p0, 1 at p1), or null if it misses or runs parallel. Möller–Trumbore, either face.
 */
export function lineTriangle(p0: Vec3, p1: Vec3, a: Vec3, b: Vec3, c: Vec3): { t: number; point: Vec3 } | null {
  const dir = sub(p1, p0);
  const e1 = sub(b, a);
  const e2 = sub(c, a);
  const p = cross(dir, e2);
  const det = dot(e1, p);
  if (Math.abs(det) < 1e-12 * Math.hypot(...dir) * Math.hypot(...e1) * Math.hypot(...e2)) return null;
  const s = sub(p0, a);
  const u = dot(s, p) / det;
  const q = cross(s, e1);
  const v = dot(dir, q) / det;
  // A little slack, so a pixel on a shared edge does not fall between its triangles.
  const eps = 1e-9;
  if (u < -eps || v < -eps || u + v > 1 + eps) return null;
  const t = dot(e2, q) / det;
  return { t, point: [p0[0] + t * dir[0], p0[1] + t * dir[1], p0[2] + t * dir[2]] };
}
