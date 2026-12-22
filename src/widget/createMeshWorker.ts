import type { MeshWorker } from '../data/meshPool.ts';

/** The widget is a single module loaded from a blob: URL, with no worker file beside it. */
export const createMeshWorker = (): MeshWorker => {
  throw new Error('the notebook widget does not support "simplify"');
};
