import type { TriangleMesh } from '@data-exp-lab/formats';
import { describe, expect, it } from 'vitest';
import { triangleCount } from './meshes.ts';
import { simplifyMesh } from './simplifyMesh.ts';

type Xyz = [number, number, number];

/** A sheet of `nx` by `ny` cells, keeping those `keep` accepts, with only the vertices they use. */
function sheet(
  nx: number,
  ny: number,
  z: (x: number, y: number) => number,
  { keep = () => true, origin = [0, 0, 0] }: { keep?: (i: number, j: number) => boolean; origin?: Xyz } = {},
): TriangleMesh {
  const numberOf = new Map<number, number>();
  const positions: number[] = [];
  const indices: number[] = [];
  const vertex = (i: number, j: number) => {
    const key = j * (nx + 1) + i;
    let v = numberOf.get(key);
    if (v === undefined) {
      numberOf.set(key, (v = numberOf.size));
      positions.push(i * 100, j * 100, z(i * 100, j * 100));
    }
    return v;
  };
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      if (!keep(i, j)) continue;
      indices.push(vertex(i, j), vertex(i + 1, j), vertex(i + 1, j + 1), vertex(i, j), vertex(i + 1, j + 1), vertex(i, j + 1));
    }
  }
  return { origin, positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
}

const vertex = (mesh: TriangleMesh, v: number): Xyz => [mesh.positions[3 * v], mesh.positions[3 * v + 1], mesh.positions[3 * v + 2]];

/** Vertices on edges that only one triangle has. */
function borderVertices(mesh: TriangleMesh): Set<string> {
  const edges = new Map<string, { ends: [number, number]; uses: number }>();
  for (let t = 0; t < triangleCount(mesh); t++) {
    for (let k = 0; k < 3; k++) {
      const a = mesh.indices[3 * t + k];
      const b = mesh.indices[3 * t + ((k + 1) % 3)];
      const key = `${Math.min(a, b)},${Math.max(a, b)}`;
      edges.set(key, { ends: [a, b], uses: (edges.get(key)?.uses ?? 0) + 1 });
    }
  }
  return new Set([...edges.values()].filter((e) => e.uses === 1).flatMap((e) => e.ends.map((v) => vertex(mesh, v).join())));
}

const sub = (a: Xyz, b: Xyz): Xyz => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Xyz, b: Xyz) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function segmentDistance(p: Xyz, a: Xyz, b: Xyz): number {
  const ab = sub(b, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / dot(ab, ab)));
  return Math.hypot(...sub(sub(p, a), [t * ab[0], t * ab[1], t * ab[2]]));
}

function triangleDistance(p: Xyz, a: Xyz, b: Xyz, c: Xyz): number {
  const u = sub(b, a);
  const v = sub(c, a);
  const w = sub(p, a);
  const [uu, uv, vv, wu, wv] = [dot(u, u), dot(u, v), dot(v, v), dot(w, u), dot(w, v)];
  const det = uu * vv - uv * uv;
  const s = (vv * wu - uv * wv) / det;
  const t = (uu * wv - uv * wu) / det;
  if (s >= 0 && t >= 0 && s + t <= 1) return Math.hypot(...sub(w, [s * u[0] + t * v[0], s * u[1] + t * v[1], s * u[2] + t * v[2]]));
  return Math.min(segmentDistance(p, a, b), segmentDistance(p, b, c), segmentDistance(p, c, a));
}

/** The largest distance from a vertex of `from` to the surface of `to`; Infinity beyond `reach` in x/y. */
function farthest(from: TriangleMesh, to: TriangleMesh, reach: number): number {
  const size = 500;
  const corners = (t: number) => [0, 1, 2].map((k) => vertex(to, to.indices[3 * t + k])) as [Xyz, Xyz, Xyz];
  const bins = new Map<string, number[]>();
  for (let t = 0; t < triangleCount(to); t++) {
    const c = corners(t);
    const span = (axis: number) => {
      const values = c.map((p) => p[axis]);
      return [Math.floor((Math.min(...values) - reach) / size), Math.floor((Math.max(...values) + reach) / size)];
    };
    const [x, y] = [span(0), span(1)];
    for (let i = x[0]; i <= x[1]; i++) {
      for (let j = y[0]; j <= y[1]; j++) {
        const key = `${i},${j}`;
        const bin = bins.get(key);
        if (bin) bin.push(t);
        else bins.set(key, [t]);
      }
    }
  }
  let worst = 0;
  for (let v = 0; v < from.positions.length / 3; v++) {
    const p = vertex(from, v);
    let nearest = Infinity;
    for (const t of bins.get(`${Math.floor(p[0] / size)},${Math.floor(p[1] / size)}`) ?? []) {
      nearest = Math.min(nearest, triangleDistance(p, ...corners(t)));
      if (nearest <= worst) break;
    }
    worst = Math.max(worst, nearest);
  }
  return worst;
}

const curved = (x: number, y: number) => 300 * Math.sin(x / 4000) * Math.cos(y / 5000) + 40 * Math.sin(x / 1100);
/** A border that wanders by a few cells along two sides. */
const ragged = (i: number, j: number) => i >= 4 + Math.round(3 * Math.sin(j / 3)) && i < 166 - Math.round(4 * Math.sin(j / 5) + ((j * 7) % 3));

describe('simplifyMesh', () => {
  it('keeps a curved sheet with a ragged border within the error, with far fewer triangles', async () => {
    const mesh = sheet(170, 160, curved, { keep: ragged });
    expect(triangleCount(mesh)).toBeGreaterThan(48_000);
    const before = { positions: mesh.positions.slice(), indices: mesh.indices.slice() };
    const maxError = 5;
    const { mesh: out, error } = await simplifyMesh(mesh, { maxError });

    expect(triangleCount(out)).toBeLessThan(0.2 * triangleCount(mesh));
    expect(error).toBeGreaterThan(0);
    expect(error).toBeLessThanOrEqual(maxError);
    expect(new Set(out.indices).size).toBe(out.positions.length / 3);
    expect(farthest(mesh, out, 2 * maxError)).toBeLessThanOrEqual(2 * maxError);
    const kept = borderVertices(out);
    expect([...borderVertices(mesh)].filter((v) => !kept.has(v))).toEqual([]);
    expect({ positions: mesh.positions, indices: mesh.indices }).toEqual(before);
  }, 30_000);

  it('reduces a flat sheet to about its border', async () => {
    const mesh = sheet(40, 40, () => 12);
    const { mesh: out, error } = await simplifyMesh(mesh, { maxError: 1 });
    expect(error).toBeLessThanOrEqual(1);
    expect(farthest(mesh, out, 1)).toBeLessThan(0.001);
    expect(triangleCount(out)).toBeLessThan(0.1 * triangleCount(mesh));
    expect(borderVertices(out)).toEqual(borderVertices(mesh));
  });

  it('keeps a tiny mesh, dropping unused vertices', async () => {
    const mesh: TriangleMesh = {
      origin: [10, 20, 30],
      positions: Float32Array.of(9, 9, 9, 0, 0, 0, 1, 0, 0, 0, 1, 0),
      indices: Uint32Array.of(1, 2, 3),
    };
    const { mesh: out, error } = await simplifyMesh(mesh, { maxError: 100 });
    expect(error).toBe(0);
    expect(out.origin).toEqual([10, 20, 30]);
    expect(out.positions.length).toBe(9);
    expect(Array.from(out.indices, (v) => vertex(out, v))).toEqual([[0, 0, 0], [1, 0, 0], [0, 1, 0]]);
  });

  it('returns a mesh that would become empty, or is empty, as it was', async () => {
    // A closed body much smaller than the error.
    const body: TriangleMesh = {
      origin: [0, 0, 0],
      positions: Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1),
      indices: Uint32Array.of(0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3),
    };
    expect(triangleCount((await simplifyMesh(body, { maxError: 1000 })).mesh)).toBeGreaterThan(0);
    const none: TriangleMesh = { origin: [0, 0, 0], positions: new Float32Array(0), indices: new Uint32Array(0) };
    expect(await simplifyMesh(none, { maxError: 1 })).toEqual({ mesh: none, error: 0 });
  });

  it('works the same at state-plane coordinates', async () => {
    const origin: Xyz = [1_000_000, 1_200_000, 500];
    const here = await simplifyMesh(sheet(60, 60, curved), { maxError: 5 });
    const there = await simplifyMesh(sheet(60, 60, curved, { origin }), { maxError: 5 });
    expect(there.mesh.origin).toEqual(origin);
    expect(there.mesh.positions).toEqual(here.mesh.positions);
    expect(there.mesh.indices).toEqual(here.mesh.indices);
  });

  it('refuses an error that is not zero or more', async () => {
    for (const maxError of [-1, NaN]) await expect(simplifyMesh(sheet(1, 1, () => 0), { maxError })).rejects.toThrow('maxError');
  });
});
