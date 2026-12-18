import { createLazPerf } from 'laz-perf/lib/worker';
import wasmUrl from 'laz-perf/lib/worker/laz-perf.wasm?url';
import { createHandler, type WorkerRequest } from '@data-exp-lab/remote';

const handle = createHandler(
  {
    createLazPerf: () => createLazPerf({ locateFile: () => wasmUrl }),
    fetch: (url, init) => fetch(url, init),
  },
  (response, transfer = []) => self.postMessage(response, { transfer }),
);

self.onmessage = (event: MessageEvent<WorkerRequest>) => handle(event.data);
