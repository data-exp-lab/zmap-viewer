import { createMeshHandler, type MeshWorkerRequest } from '@data-exp-lab/layers';

const handle = createMeshHandler((response, transfer = []) => self.postMessage(response, { transfer }));

self.onmessage = (event: MessageEvent<MeshWorkerRequest>) => void handle(event.data);
