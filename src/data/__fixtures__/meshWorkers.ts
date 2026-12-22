import { createMeshHandler, type MeshWorkerResponse } from '@data-exp-lab/layers';
import type { MeshWorker } from '../meshPool';

/** Workers that run the real handler on this thread, and count what they are doing. */
export function fakeWorkers() {
  const state = { created: 0, terminated: 0, busy: 0, mostBusy: 0, posted: 0 };
  const createWorker = (): MeshWorker => {
    state.created++;
    let dead = false;
    const worker: MeshWorker = {
      onmessage: null,
      onerror: null,
      terminate: () => {
        dead = true;
        state.terminated++;
      },
      postMessage: (request) => {
        state.posted++;
        state.mostBusy = Math.max(state.mostBusy, ++state.busy);
        const handle = createMeshHandler((response: MeshWorkerResponse) =>
          setTimeout(() => {
            state.busy--;
            if (!dead) worker.onmessage?.({ data: response } as MessageEvent<MeshWorkerResponse>);
          }, 1),
        );
        void handle(request);
      },
    };
    return worker;
  };
  return { state, createWorker };
}
