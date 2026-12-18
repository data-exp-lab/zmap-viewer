/** The worker's side of the message protocol, separate from the Worker globals. */
import type { LazPerf } from 'laz-perf';
import { createSceneTransform, type SceneTransform } from '@data-exp-lab/geo';
import type { Vec3 } from '@data-exp-lab/core';
import type { PointCloudData } from '@data-exp-lab/layers';
import type { Progress, RemoteFetch } from '../types.ts';
import { loadNodes, type NodeRequest } from './pipeline.ts';

export type WorkerRequest =
  | ({ type: 'init'; origin: Vec3 } & SceneTransform['definition'])
  | { type: 'fetch'; id: number; nodes: NodeRequest[]; groundOnly: boolean }
  | { type: 'abort'; id: number };

export type WorkerResponse =
  | { type: 'progress'; id: number; progress: Progress }
  | { type: 'done'; id: number; data: PointCloudData; nodeBytes: number[] }
  | { type: 'error'; id: number; message: string };

export interface HandlerDependencies {
  createLazPerf: () => Promise<LazPerf>;
  fetch: RemoteFetch;
}

type Post = (response: WorkerResponse, transfer?: Transferable[]) => void;

/** `init` must come first; an aborted job sends nothing more. */
export function createHandler(deps: HandlerDependencies, post: Post): (request: WorkerRequest) => void {
  let context: Promise<{ lazPerf: LazPerf; transform: SceneTransform; origin: Vec3 }> | undefined;
  const jobs = new Map<number, AbortController>();

  async function init({ prjText, gridData, origin }: Extract<WorkerRequest, { type: 'init' }>) {
    const [lazPerf, transform] = await Promise.all([deps.createLazPerf(), createSceneTransform(prjText, { gridData })]);
    return { lazPerf, transform, origin };
  }

  async function run({ id, nodes, groundOnly }: Extract<WorkerRequest, { type: 'fetch' }>) {
    const job = new AbortController();
    jobs.set(id, job);
    try {
      if (!context) throw new Error('The point cloud worker is not initialized');
      const { data, nodeBytes } = await loadNodes(
        nodes,
        groundOnly,
        { ...(await context), fetch: deps.fetch },
        job.signal,
        (progress) => post({ type: 'progress', id, progress }),
      );
      if (!job.signal.aborted) post({ type: 'done', id, data, nodeBytes }, [data.positions.buffer, data.elevations.buffer]);
    } catch (err) {
      if (!job.signal.aborted) post({ type: 'error', id, message: err instanceof Error ? err.message : String(err) });
    } finally {
      jobs.delete(id);
    }
  }

  return (request) => {
    switch (request.type) {
      case 'init':
        context = init(request);
        // Reported by the fetch that awaits it.
        context.catch(() => {});
        break;
      case 'fetch':
        void run(request);
        break;
      case 'abort':
        jobs.get(request.id)?.abort();
        break;
    }
  };
}
