import { existsSync } from 'node:fs';
import { open, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDatasetLayout, type DatasetFiles, type ResolvedDataset, type ResolveOptions } from '../src/data/resolveDataset.ts';

export { LAYOUT_FILE, datasetFiles, displayOrder, gridPath, type DatasetLayout, type SurfaceLayout } from '../src/data/layout.ts';
export type { ResolvedDataset };

/** Synthetic dataset written by `npm run synth`. Other datasets are read only when named with `DATASET`. */
export const DEFAULT_DATASET_DIR = fileURLToPath(new URL('../.synthetic/', import.meta.url));

function nodeFiles(root: string): DatasetFiles {
  const abs = (p: string): string => join(root, p);
  return {
    async list(dir) {
      const entries = await readdir(abs(dir), { withFileTypes: true });
      return entries.filter((e) => e.isFile()).map((e) => e.name);
    },
    readText: (path) => readFile(abs(path), 'utf8'),
    readBytes: async (path) => {
      const b = await readFile(abs(path));
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    },
    readRange: async (path, start, length) => {
      const file = await open(abs(path), 'r');
      try {
        const out = new Uint8Array(length);
        const { bytesRead } = await file.read(out, 0, length, start);
        return out.subarray(0, bytesRead);
      } finally {
        await file.close();
      }
    },
    exists: async (path) => existsSync(abs(path)),
    label: (path) => abs(path),
  };
}

/** Resolves a dataset directory on disk; see {@link resolveDatasetLayout}. */
export function readLayout(srcDir: string, options?: ResolveOptions): Promise<ResolvedDataset> {
  return resolveDatasetLayout(nodeFiles(srcDir), options);
}
