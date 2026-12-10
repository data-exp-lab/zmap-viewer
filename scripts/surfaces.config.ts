import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LAYOUT_FILE, parseLayout, type DatasetLayout } from '../src/data/layout.ts';

export { LAYOUT_FILE, displayOrder, gridPath, type DatasetLayout, type SurfaceLayout } from '../src/data/layout.ts';

/** Synthetic dataset written by `npm run synth`. Other datasets are read only when named with `DATASET`. */
export const DEFAULT_DATASET_DIR = fileURLToPath(new URL('../.synthetic/', import.meta.url));

export function readLayout(srcDir: string): DatasetLayout {
  const path = join(srcDir, LAYOUT_FILE);
  if (!existsSync(path)) throw new Error(`${srcDir}: no ${LAYOUT_FILE}; every dataset directory needs one`);
  return parseLayout(readFileSync(path, 'utf8'), path);
}
