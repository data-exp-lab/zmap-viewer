import { isCandidateFile, resolveLayout, type SkippedFile } from './autoLayout.ts';
import { LAYOUT_FILE, parseSourceLayout, validateLayout, type DatasetLayout, type SourceLayout } from './layout.ts';

/** Read access to a dataset directory. Paths use forward slashes and are relative to the dataset root ('.' is the root). */
export interface DatasetFiles {
  /** Names of the regular files directly in `dir`. */
  list(dir: string): Promise<string[]>;
  /** Text of a file. Rejects if it is missing. */
  readText(path: string): Promise<string>;
  exists(path: string): Promise<boolean>;
  /** How to show `path` in error messages (e.g. the full disk path). Defaults to `path`. */
  label?(path: string): string;
}

export interface ResolvedDataset {
  layout: DatasetLayout;
  /** Files in a scanned directory that did not parse as ZMAP. */
  skipped: SkippedFile[];
}

const joinPath = (dir: string, name: string): string => (dir === '.' || dir === '' ? name : `${dir.replace(/\/+$/, '')}/${name}`);

async function scan(files: DatasetFiles, source: SourceLayout): Promise<ResolvedDataset> {
  const label = files.label ?? ((p: string) => p);
  if (source.gridDir !== '.' && !(await files.exists(source.gridDir))) {
    throw new Error(`${label(source.gridDir)}: grid directory not found`);
  }
  const names = (await files.list(source.gridDir)).filter(isCandidateFile);
  const candidates = await Promise.all(
    names.map(async (name) => ({ name, text: await files.readText(joinPath(source.gridDir, name)) })),
  );
  return resolveLayout(source, candidates);
}

/**
 * Resolves a dataset to a fully listed layout: a `layout.json` with surfaces is used as is,
 * one without scans `gridDir`, and with no `layout.json` the root's single `.prj` is used and
 * the root itself is scanned.
 */
export async function resolveDatasetLayout(files: DatasetFiles): Promise<ResolvedDataset> {
  const label = files.label ?? ((p: string) => p);
  if (await files.exists(LAYOUT_FILE)) {
    const path = label(LAYOUT_FILE);
    const source = parseSourceLayout(await files.readText(LAYOUT_FILE), path);
    if (source.surfaces) return { layout: validateLayout(source, path), skipped: [] };
    return scan(files, source);
  }
  const prjs = (await files.list('.')).filter((n) => /\.prj$/i.test(n) && !n.startsWith('.'));
  if (prjs.length !== 1) {
    const found = prjs.length ? `found ${prjs.length} .prj files (${prjs.join(', ')})` : 'found no .prj file';
    throw new Error(`${label('.')}: no ${LAYOUT_FILE}, and ${found}; add a ${LAYOUT_FILE} or keep exactly one .prj at the top level`);
  }
  return scan(files, { gridDir: '.', prjPath: prjs[0] });
}
