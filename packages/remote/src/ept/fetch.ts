/** Main-thread side: runs a planned point cloud fetch in the worker. */
import type { SceneTransform } from '@data-exp-lab/geo';
import type { Vec3 } from '@data-exp-lab/core';
import type { PointCloudData } from '@data-exp-lab/layers';
import type { Progress, RemoteContext } from '../types.ts';
import type { WorkerRequest, WorkerResponse } from './handler.ts';
import { concatPoints, type NodeRequest } from './pipeline.ts';
import type { EptPlan } from './plan.ts';
import { recordTransfer } from './sizes.ts';

export interface EptWorker {
  postMessage(request: WorkerRequest): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

interface Job {
  settle(response: Exclude<WorkerResponse, { type: 'progress' }>): void;
  onProgress(p: Progress): void;
}

interface Session {
  worker: EptWorker;
  transform: SceneTransform;
  origin: Vec3;
  jobs: Map<number, Job>;
}

function nodeRequests({ selections, quad }: EptPlan): NodeRequest[] {
  return selections.flatMap(({ ept: { metadata, hierarchy }, nodes, exclude }) =>
    nodes.map(({ key }) => ({
      url: `${hierarchy.baseUrl}ept-data/${key}.laz`,
      scale: metadata.scale,
      offset: metadata.offset,
      ...(quad?.length && { include: quad }),
      ...(exclude?.length && { exclude }),
    })),
  );
}

/** Reports the compressed bytes and hierarchy point count fetched from each project. */
function recordSizes({ selections }: EptPlan, nodeBytes: readonly number[], record: typeof recordTransfer): void {
  let i = 0;
  for (const { project, nodes } of selections) {
    let bytes = 0;
    let points = 0;
    for (const node of nodes) {
      bytes += nodeBytes[i++] ?? 0;
      points += node.points;
    }
    record(project.eptUrl, bytes, points);
  }
}

/**
 * The returned function keeps one worker for as long as the transform and origin stay the same. It
 * replaces the worker after a failure. Download sizes go to `record`.
 */
export function createEptFetcher(createWorker: () => EptWorker, record: typeof recordTransfer = recordTransfer) {
  let session: Session | null = null;
  let lastId = 0;

  function close(closing: Session, reason: string): void {
    if (session === closing) session = null;
    closing.worker.terminate();
    for (const [id, job] of closing.jobs) job.settle({ type: 'error', id, message: reason });
  }

  function open(transform: SceneTransform, origin: Vec3): Session {
    if (session?.transform === transform && session.origin.every((v, i) => v === origin[i])) return session;
    if (session) close(session, 'The scene changed during the fetch');

    const opened: Session = { worker: createWorker(), transform, origin: [...origin], jobs: new Map() };
    opened.worker.onmessage = ({ data: response }) => {
      const job = opened.jobs.get(response.id);
      if (!job) return;
      if (response.type === 'progress') {
        job.onProgress(response.progress);
        return;
      }
      job.settle(response);
      if (response.type === 'error' && opened.jobs.size === 0) close(opened, response.message);
    };
    opened.worker.onerror = (event) => close(opened, `The point cloud worker failed: ${event.message || 'unknown error'}`);
    opened.worker.postMessage({ type: 'init', ...transform.definition, origin: opened.origin });
    session = opened;
    return opened;
  }

  return async function fetchEptPoints(
    plan: EptPlan,
    ctx: Pick<RemoteContext, 'transform' | 'origin'>,
    signal: AbortSignal,
    onProgress: (p: Progress) => void,
  ): Promise<PointCloudData> {
    signal.throwIfAborted();
    const nodes = nodeRequests(plan);
    if (nodes.length === 0) return concatPoints([], ctx.origin);

    const { worker, jobs } = open(ctx.transform, ctx.origin);
    const id = ++lastId;
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        jobs.delete(id);
        worker.postMessage({ type: 'abort', id });
        reject(signal.reason);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      jobs.set(id, {
        onProgress,
        settle(response) {
          jobs.delete(id);
          signal.removeEventListener('abort', onAbort);
          if (response.type === 'done') {
            recordSizes(plan, response.nodeBytes, record);
            resolve(response.data);
          }
          else reject(new Error(response.message));
        },
      });
      worker.postMessage({ type: 'fetch', id, nodes, groundOnly: plan.groundOnly });
    });
  };
}

/** Fetches a plan's points: what {@link createEptFetcher} returns. */
export type EptPointFetcher = ReturnType<typeof createEptFetcher>;
