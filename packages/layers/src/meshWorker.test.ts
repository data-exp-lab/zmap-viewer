import { describe, expect, it } from 'vitest';
import { createMeshHandler, type MeshWorkerResponse } from './meshWorker.ts';

type Xyz = [number, number, number];

/** A multipatch record's content with one part that is a list of triangles. */
function record(points: Xyz[]): Uint8Array {
  const xyAt = 52;
  const zAt = xyAt + 16 * points.length + 16;
  const out = new Uint8Array(zAt + 8 * points.length);
  const view = new DataView(out.buffer);
  view.setInt32(0, 31, true);
  view.setInt32(36, 1, true);
  view.setInt32(40, points.length, true);
  view.setInt32(48, 6, true);
  points.forEach(([x, y, z], i) => {
    view.setFloat64(xyAt + 16 * i, x, true);
    view.setFloat64(xyAt + 16 * i + 8, y, true);
    view.setFloat64(zAt + 8 * i, z, true);
  });
  return out;
}

/** A flat square of `n` by `n` cells at state-plane coordinates. */
function square(n: number): Xyz[] {
  const at = (i: number, j: number): Xyz => [1_000_000 + 100 * i, 1_200_000 + 100 * j, 500];
  const out: Xyz[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) out.push(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j), at(i + 1, j + 1), at(i, j + 1));
  }
  return out;
}

function run() {
  const posted: { response: MeshWorkerResponse; transfer?: Transferable[] }[] = [];
  const handle = createMeshHandler((response, transfer) => posted.push({ response, transfer }));
  return { posted, handle };
}

describe('createMeshHandler', () => {
  it('posts the simplified mesh with its counts and buffers to transfer', async () => {
    const { posted, handle } = run();
    await handle({ type: 'simplify', id: 3, content: record(square(10)), maxError: 1 });
    expect(posted).toHaveLength(1);
    const { response, transfer } = posted[0];
    if (response.type !== 'done') throw new Error(response.message);
    expect(response).toMatchObject({ id: 3, sourceTriangles: 200, skippedRings: 0 });
    expect(response.triangles).toBe(response.mesh.indices.length / 3);
    expect(response.triangles).toBeLessThan(200);
    expect(response.mesh.origin).toEqual([1_000_500, 1_200_500, 500]);
    expect(transfer).toEqual([response.mesh.positions.buffer, response.mesh.indices.buffer]);
  });

  it('measures the error in scaled units and gives the mesh back in its own', async () => {
    const { posted, handle } = run();
    // A bump 1 unit high in the middle of the square: 100 once z is scaled.
    const bumped = (): Uint8Array => record(square(2).map(([x, y, z]) => [x, y, x === 1_000_100 && y === 1_200_100 ? z + 1 : z]));
    await handle({ type: 'simplify', id: 1, content: bumped(), maxError: 10 });
    await handle({ type: 'simplify', id: 2, content: bumped(), maxError: 10, scale: [1, 1, 100] });
    const [plain, scaled] = posted.map(({ response }) => {
      if (response.type !== 'done') throw new Error(response.message);
      return response;
    });
    expect(plain.triangles).toBeLessThan(scaled.triangles);
    expect(scaled.triangles).toBe(8);
    const z = Array.from(scaled.mesh.positions.filter((_, i) => i % 3 === 2), (v) => v + scaled.mesh.origin[2]);
    expect(Math.max(...z) - Math.min(...z)).toBeCloseTo(1, 4);
  });

  it('posts errors as messages', async () => {
    const { posted, handle } = run();
    await handle({ type: 'simplify', id: 1, content: record(square(1)).subarray(0, 60), maxError: 1 });
    await handle({ type: 'simplify', id: 2, content: record(square(1)), maxError: -1 });
    expect(posted.map((p) => p.response)).toEqual([
      { type: 'error', id: 1, message: expect.stringContaining('impossible counts') },
      { type: 'error', id: 2, message: expect.stringContaining('maxError') },
    ]);
    expect(posted.every((p) => p.transfer === undefined)).toBe(true);
  });
});
