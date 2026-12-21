/** The worker's side of reading and simplifying meshes, separate from the Worker globals. */
import { parseMultiPatchRecord, type TriangleMesh } from '@data-exp-lab/formats';
import { triangleCount } from './meshes.ts';
import { simplifyMesh } from './simplifyMesh.ts';

export interface MeshWorkerRequest {
  type: 'simplify';
  id: number;
  /**
   * One multipatch record's content. To transfer it, send a copy (`slice`) rather than a view of a
   * larger read.
   */
  content: Uint8Array;
  /** In the file's units, or in those `scale` converts to. Omitted, the mesh is as published. */
  maxError?: number;
  /** Factors of x, y and z from the file's units to those of `maxError`. The mesh comes back in the file's. */
  scale?: [number, number, number];
}

export type MeshWorkerResponse =
  | {
      type: 'done';
      id: number;
      mesh: TriangleMesh;
      error: number;
      /** Triangles before and after simplifying. */
      sourceTriangles: number;
      triangles: number;
      skippedRings: number;
    }
  | { type: 'error'; id: number; message: string };

type Post = (response: MeshWorkerResponse, transfer?: Transferable[]) => void;

function scaled(mesh: TriangleMesh, factors: readonly number[]): TriangleMesh {
  return { ...mesh, positions: mesh.positions.map((v, i) => v * factors[i % 3]) };
}

/** Each request is answered once; the promise does not reject for a bad record. */
export function createMeshHandler(post: Post): (request: MeshWorkerRequest) => Promise<void> {
  return async ({ id, content, maxError, scale }) => {
    try {
      const record = parseMultiPatchRecord(content);
      let { mesh } = record;
      let error = 0;
      if (maxError !== undefined) {
        const simplified = await simplifyMesh(scale ? scaled(mesh, scale) : mesh, { maxError });
        error = simplified.error;
        mesh = scale ? scaled(simplified.mesh, scale.map((s) => 1 / s)) : simplified.mesh;
      }
      post(
        {
          type: 'done',
          id,
          mesh,
          error,
          sourceTriangles: triangleCount(record.mesh),
          triangles: triangleCount(mesh),
          skippedRings: record.skippedRings,
        },
        [mesh.positions.buffer, mesh.indices.buffer],
      );
    } catch (err) {
      post({ type: 'error', id, message: err instanceof Error ? err.message : String(err) });
    }
  };
}
