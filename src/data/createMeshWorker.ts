import type { MeshWorker } from './meshPool.ts';

export const createMeshWorker = (): MeshWorker => new Worker(new URL('./meshWorker.ts', import.meta.url), { type: 'module' });
