import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { LAYOUT_FILE, readLayout } from '../surfaces.config.ts';

async function listFiles(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true, recursive: true });
  return entries
    .filter((e) => e.isFile())
    .map((e) => relative(root, join(e.parentPath, e.name)).split(sep).join('/'))
    .sort();
}

/** `layout.json` without `$schema`, a path relative to wherever the dataset was generated. */
function layoutContent(text: string): string {
  try {
    const { $schema: _schema, ...rest } = JSON.parse(text) as Record<string, unknown>;
    return JSON.stringify(rest);
  } catch {
    return text;
  }
}

/**
 * Compares a build's data directory with a reference synthetic dataset: the build must hold exactly the
 * files the reference's resolved layout names, byte for byte, plus the resolved `layout.json` the dataset
 * plugin writes (its `$schema` may differ). Returns the differences; an empty list means the build carries
 * only the reference data.
 */
export async function compareBuildData(dataDir: string, referenceDir: string): Promise<string[]> {
  const { layout } = await readLayout(referenceDir);
  const expected = new Map<string, Buffer>();
  expected.set(LAYOUT_FILE, Buffer.from(JSON.stringify(layout, null, 2) + '\n'));
  for (const rel of [layout.prjPath, ...layout.surfaces.map((s) => `${layout.gridDir}/${s.file}`)]) {
    expected.set(rel, await readFile(join(referenceDir, rel)));
  }

  let actual: string[];
  try {
    actual = await listFiles(dataDir);
  } catch {
    return [`no data directory at ${dataDir}`];
  }

  const problems: string[] = [];
  for (const rel of actual) {
    const want = expected.get(rel);
    if (!want) problems.push(`unexpected file: ${rel}`);
    else {
      const got = await readFile(join(dataDir, rel));
      const same = rel === LAYOUT_FILE ? layoutContent(got.toString()) === layoutContent(want.toString()) : want.equals(got);
      if (!same) problems.push(`differs from the synthetic dataset: ${rel}`);
    }
  }
  for (const rel of expected.keys()) {
    if (!actual.includes(rel)) problems.push(`missing file: ${rel}`);
  }
  return problems;
}
