/**
 * Triangle meshes as published (surfaces cut by faults, closed bodies, steep faults): their
 * bounds, normals that do not depend on the files' winding, and how their features are colored.
 */
import type { Bounds, Vec3 } from '@data-exp-lab/core';
import type { TriangleMesh } from '@data-exp-lab/formats';
import type { ColumnTable } from '@data-exp-lab/tables';
import { categoryColors, MISSING_COLOR } from './categories.ts';
import type { ColormapName } from './colormaps.ts';
import { percentileRange } from './points.ts';

/** One drawn mesh and its row in the layer's table. */
export interface MeshFeature {
  row: number;
  /** Scene x/y and elevations in feet, relative to its `origin`. */
  mesh: TriangleMesh;
}

export type MeshColorMode = 'color' | 'elevation' | 'property';

/** The settings a mesh layer is colored by, as the document holds them. */
export interface MeshColorSettings {
  /** `#rrggbb`. */
  color: string;
  colorMode: MeshColorMode;
  property: string | null;
  colormap: ColormapName;
  range: [number, number] | null;
}

/** How each feature of a mesh layer is colored, resolved against its data. */
export type MeshColoring =
  | { kind: 'color'; color: string }
  /** Each vertex by its elevation, feet. */
  | { kind: 'elevation'; colormap: ColormapName; range: [number, number] }
  /** Each feature by its value in a numeric column, by table row (NaN where it has none). */
  | { kind: 'number'; column: string; values: ArrayLike<number>; colormap: ColormapName; range: [number, number] }
  /** Each feature by its category in a column, by table row (-1 where it has none). */
  | { kind: 'category'; column: string; codes: ArrayLike<number>; categories: readonly string[]; colors: Map<string, string> };

export function triangleCount(mesh: TriangleMesh): number {
  return Math.floor(mesh.indices.length / 3);
}

/** Bounds of the vertices used by triangles, in scene coordinates; inverted infinities when there are none. */
export function meshBounds(mesh: TriangleMesh): Bounds {
  const b: Bounds = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
  const { positions: p, indices, origin } = mesh;
  for (let k = 0; k < 3 * triangleCount(mesh); k++) {
    const at = 3 * indices[k];
    for (let axis = 0; axis < 3; axis++) {
      const v = p[at + axis];
      if (!Number.isFinite(v)) continue;
      if (v < b[2 * axis]) b[2 * axis] = v;
      if (v > b[2 * axis + 1]) b[2 * axis + 1] = v;
    }
  }
  for (let axis = 0; axis < 3; axis++) {
    b[2 * axis] += origin[axis];
    b[2 * axis + 1] += origin[axis];
  }
  return b;
}

export function unionBounds(bounds: Iterable<Bounds>): Bounds {
  const b: Bounds = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
  for (const o of bounds) {
    for (let axis = 0; axis < 3; axis++) {
      b[2 * axis] = Math.min(b[2 * axis], o[2 * axis]);
      b[2 * axis + 1] = Math.max(b[2 * axis + 1], o[2 * axis + 1]);
    }
  }
  return b;
}

/** Corners of triangle `t` in scene coordinates, or null if there is no such triangle. */
export function meshTriangle(mesh: TriangleMesh, t: number): [Vec3, Vec3, Vec3] | null {
  if (!Number.isInteger(t) || t < 0 || t >= triangleCount(mesh)) return null;
  const { positions: p, indices, origin: [ox, oy, oz] } = mesh;
  const corner = (k: number): Vec3 => [p[3 * k] + ox, p[3 * k + 1] + oy, p[3 * k + 2] + oz];
  return [corner(indices[3 * t]), corner(indices[3 * t + 1]), corner(indices[3 * t + 2])];
}

/**
 * The triangles with one winding direction across each connected, orientable piece of the mesh:
 * a triangle is turned over when it runs a shared edge the same way as its neighbor. Which way a
 * piece ends up facing is arbitrary; lighting both sides makes that not matter. Edges shared by
 * more than two triangles join only the first two.
 */
export function orientTriangles(indices: Uint32Array): Uint32Array {
  const n = Math.floor(indices.length / 3);
  const out = indices.slice(0, 3 * n);
  let vertices = 0;
  for (const i of out) if (i >= vertices) vertices = i + 1;
  // Across edge k of triangle t (from corner k to corner k+1): the neighbor, and whether it runs the edge the same way.
  const neighbor = new Int32Array(3 * n).fill(-1);
  const sameWay = new Uint8Array(3 * n);
  const firstSlot = new Map<number, number>();
  for (let s = 0; s < 3 * n; s++) {
    const a = out[s];
    const b = out[s - (s % 3) + ((s % 3) + 1) % 3];
    if (a === b) continue;
    const key = Math.min(a, b) * vertices + Math.max(a, b);
    const other = firstSlot.get(key);
    if (other === undefined) {
      firstSlot.set(key, s);
    } else if (other >= 0) {
      const same = out[other] === a ? 1 : 0;
      neighbor[s] = Math.floor(other / 3);
      neighbor[other] = Math.floor(s / 3);
      sameWay[s] = sameWay[other] = same;
      firstSlot.set(key, -1);
    }
  }
  const flip = new Uint8Array(n);
  const seen = new Uint8Array(n);
  const queue = new Int32Array(n);
  for (let start = 0; start < n; start++) {
    if (seen[start]) continue;
    seen[start] = 1;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    while (head < tail) {
      const t = queue[head++];
      for (let k = 0; k < 3; k++) {
        const u = neighbor[3 * t + k];
        if (u < 0 || seen[u]) continue;
        seen[u] = 1;
        flip[u] = flip[t] ^ sameWay[3 * t + k];
        queue[tail++] = u;
      }
    }
  }
  for (let t = 0; t < n; t++) {
    if (!flip[t]) continue;
    const b = out[3 * t + 1];
    out[3 * t + 1] = out[3 * t + 2];
    out[3 * t + 2] = b;
  }
  return out;
}

/** Unit normal of each vertex, area-weighted over the triangles around it, for triangles of one winding (see {@link orientTriangles}). */
export function vertexNormals(positions: Float32Array, indices: Uint32Array): Float32Array {
  const normals = new Float32Array(positions.length);
  const sums = new Float64Array(positions.length);
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = 3 * indices[t];
    const b = 3 * indices[t + 1];
    const c = 3 * indices[t + 2];
    const e1x = positions[b] - positions[a];
    const e1y = positions[b + 1] - positions[a + 1];
    const e1z = positions[b + 2] - positions[a + 2];
    const e2x = positions[c] - positions[a];
    const e2y = positions[c + 1] - positions[a + 1];
    const e2z = positions[c + 2] - positions[a + 2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    if (!Number.isFinite(nx + ny + nz)) continue;
    for (const v of [a, b, c]) {
      sums[v] += nx;
      sums[v + 1] += ny;
      sums[v + 2] += nz;
    }
  }
  for (let v = 0; v < sums.length; v += 3) {
    const len = Math.hypot(sums[v], sums[v + 1], sums[v + 2]);
    if (len > 0) {
      normals[v] = sums[v] / len;
      normals[v + 1] = sums[v + 1] / len;
      normals[v + 2] = sums[v + 2] / len;
    } else {
      normals[v + 2] = 1;
    }
  }
  return normals;
}

/** The smallest and largest elevation (feet) of the features' triangles, or null when they have none. */
export function meshZRange(features: Iterable<MeshFeature>): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const f of features) {
    const b = meshBounds(f.mesh);
    lo = Math.min(lo, b[4]);
    hi = Math.max(hi, b[5]);
  }
  return lo <= hi ? [lo, hi] : null;
}

const SOME_RANGE: [number, number] = [0, 1];

/**
 * How a mesh layer is colored: by its color, by elevation over `range` (else `zRange`), or by
 * the named column of `table` (numbers over `range`, else their 2nd to 98th percentile; categories
 * with the category colors). Coloring by a column the table does not have falls back to the color.
 */
export function meshColoring(settings: MeshColorSettings, table: ColumnTable | null, zRange: [number, number] | null): MeshColoring {
  const { colorMode, colormap, range } = settings;
  if (colorMode === 'elevation') return { kind: 'elevation', colormap, range: range ?? zRange ?? SOME_RANGE };
  const column = colorMode === 'property' && settings.property !== null ? table?.columns.find((c) => c.name === settings.property) : undefined;
  if (!column) return { kind: 'color', color: settings.color };
  if (column.type === 'number') {
    const own = range ?? percentileRange(Float32Array.from(column.values), 2, 98);
    return { kind: 'number', column: column.name, values: column.values, colormap, range: own ?? SOME_RANGE };
  }
  return { kind: 'category', column: column.name, codes: column.codes, categories: column.categories, colors: categoryColors(column.categories) };
}

/** The one color of the feature at table row `row`, or null when its color comes from a colormap. */
export function featureColor(coloring: MeshColoring, row: number): string | null {
  switch (coloring.kind) {
    case 'color':
      return coloring.color;
    case 'category': {
      const code = coloring.codes[row] ?? -1;
      return code >= 0 ? (coloring.colors.get(coloring.categories[code]) ?? MISSING_COLOR) : MISSING_COLOR;
    }
    default:
      return null;
  }
}
