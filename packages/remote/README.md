# @data-exp-lab/remote

Layers fetched from public services for the area in view, with a budget and an explicit Fetch.

- **`RemoteSource`**: what a source provides: settings, the area it would fetch for a view (`fetchArea`), a `plan` with an estimate (points, download, memory), and `fetch`, which returns `LayerData` (from `@data-exp-lab/layers`).
- **`RemoteLayerController`**: runs one source against a changing view. It replans after the view settles (live, or on request for sources whose planning makes requests), keeps fetches over budget behind a confirmation, cancels stale work and reports progress. `statusLines` turns its state into the two status lines a panel shows.
- **USGS 3DEP lidar** (Entwine Point Tiles): `createEptSource(index, fetcher)` over any list of projects (`toProjectEntry` builds entries from the USGS boundaries GeoJSON). Where projects overlap, each place gets the newest project covering it. Octree depth follows the view and a finest spacing. Points are decoded from LAZ in a worker; points outside the view or in a newer project are dropped.

The worker is the app's, because loading the LAZ decoder's `.wasm` depends on the bundler. With Vite:

```ts
// worker.ts
import { createLazPerf } from 'laz-perf/lib/worker';
import wasmUrl from 'laz-perf/lib/worker/laz-perf.wasm?url';
import { createHandler, type WorkerRequest } from '@data-exp-lab/remote';

const handle = createHandler(
  { createLazPerf: () => createLazPerf({ locateFile: () => wasmUrl }), fetch: (url, init) => fetch(url, init) },
  (response, transfer = []) => self.postMessage(response, { transfer }),
);
self.onmessage = (event: MessageEvent<WorkerRequest>) => handle(event.data);

// source.ts
import { createEptFetcher, createEptSource, EptCache, measuredBytesPerPoint } from '@data-exp-lab/remote';

const fetcher = createEptFetcher(() => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }));
export const lidar = createEptSource({ projects, cache: new EptCache(fetch), bytesPerPoint: measuredBytesPerPoint }, fetcher);
```
