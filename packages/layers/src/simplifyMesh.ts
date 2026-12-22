/** Fewer triangles for a mesh, within a distance of the original. */
import type { TriangleMesh } from '@data-exp-lab/formats';

export interface SimplifiedMesh {
  mesh: TriangleMesh;
  /** The simplifier's estimate of how far the surface moved, in the mesh's units. */
  error: number;
}

/**
 * Collapses edges while the estimated error stays within `maxError`, in the mesh's own units.
 * Borders, where faults end or meet, are kept, and unused vertices are dropped. A mesh that would
 * become empty is returned as it was (the same object).
 */
export async function simplifyMesh(mesh: TriangleMesh, { maxError }: { maxError: number }): Promise<SimplifiedMesh> {
  if (!(maxError >= 0)) throw new Error(`maxError must be zero or more, not ${maxError}`);
  if (mesh.indices.length === 0) return { mesh, error: 0 };
  const { MeshoptSimplifier } = await import('meshoptimizer/simplifier');
  if (!MeshoptSimplifier.supported) throw new Error('Simplifying meshes needs WebAssembly');
  await MeshoptSimplifier.ready;
  // A target of no indices leaves the error limit to decide where to stop.
  const [indices, error] = MeshoptSimplifier.simplify(mesh.indices, mesh.positions, 3, 0, maxError, ['ErrorAbsolute', 'LockBorder']);
  if (indices.length === 0) return { mesh, error: 0 };
  // Renumbers `indices` in place.
  const [remap, used] = MeshoptSimplifier.compactMesh(indices);
  const positions = new Float32Array(3 * used);
  remap.forEach((to, from) => {
    if (to !== 0xffffffff) positions.set(mesh.positions.subarray(3 * from, 3 * from + 3), 3 * to);
  });
  return { mesh: { origin: [...mesh.origin], positions, indices }, error };
}
