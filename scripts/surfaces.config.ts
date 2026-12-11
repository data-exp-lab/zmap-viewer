import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isCandidateFile, resolveLayout, type SkippedFile } from '../src/data/autoLayout.ts';
import { LAYOUT_FILE, parseSourceLayout, validateLayout, type DatasetLayout, type SourceLayout } from '../src/data/layout.ts';

export { LAYOUT_FILE, displayOrder, gridPath, type DatasetLayout, type SurfaceLayout } from '../src/data/layout.ts';

/** Synthetic dataset written by `npm run synth`. Other datasets are read only when named with `DATASET`. */
export const DEFAULT_DATASET_DIR = fileURLToPath(new URL('../.synthetic/', import.meta.url));

export interface ResolvedDataset {
  layout: DatasetLayout;
  /** Files in a scanned directory that did not parse as ZMAP. */
  skipped: SkippedFile[];
}

function topLevelFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => e.name);
}

function scan(dir: string, source: SourceLayout): ResolvedDataset {
  const gridDir = join(dir, source.gridDir);
  if (!existsSync(gridDir)) throw new Error(`${gridDir}: grid directory not found`);
  const files = topLevelFiles(gridDir)
    .filter(isCandidateFile)
    .map((name) => ({ name, text: readFileSync(join(gridDir, name), 'utf8') }));
  return resolveLayout(source, files);
}

/**
 * Resolves a dataset directory to a fully listed layout: a `layout.json` with surfaces is used as is,
 * one without scans `gridDir`, and with no `layout.json` the directory's single `.prj` is used and
 * the directory itself is scanned.
 */
export function readLayout(srcDir: string): ResolvedDataset {
  const path = join(srcDir, LAYOUT_FILE);
  if (existsSync(path)) {
    const source = parseSourceLayout(readFileSync(path, 'utf8'), path);
    if (source.surfaces) return { layout: validateLayout(source, path), skipped: [] };
    return scan(srcDir, source);
  }
  const prjs = topLevelFiles(srcDir).filter((n) => /\.prj$/i.test(n) && !n.startsWith('.'));
  if (prjs.length !== 1) {
    const found = prjs.length ? `found ${prjs.length} .prj files (${prjs.join(', ')})` : 'found no .prj file';
    throw new Error(`${srcDir}: no ${LAYOUT_FILE}, and ${found}; add a ${LAYOUT_FILE} or keep exactly one .prj at the top level`);
  }
  return scan(srcDir, { gridDir: '.', prjPath: prjs[0] });
}
