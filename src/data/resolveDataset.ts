import { isCandidateFile, resolveLayout, type SkippedFile } from './autoLayout.ts';
import { LAYOUT_FILE, parseSourceLayout, validateLayout, type DatasetLayout, type HoleSetLayout, type SourceLayout } from './layout.ts';
import { csvHeader, findHoleSchema, HOLE_SCHEMAS, type HoleSchema } from '@data-exp-lab/formats';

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

/**
 * CSV tables in a scanned directory that a hole schema recognises, as one hole set per schema.
 * Tables a layout already lists are left alone.
 */
export function discoverHoleSets(
  candidates: readonly { name: string; text: string }[],
  source: SourceLayout,
  schemas: readonly HoleSchema[],
): { holes: HoleSetLayout[]; used: Set<string> } {
  const listed = new Set((source.holes ?? []).flatMap((h) => h.files));
  const taken = new Set([...(source.holes ?? []).map((h) => h.id), ...(source.images ?? []).map((i) => i.id), ...(source.data ?? []).map((d) => d.id)]);
  const bySchema = new Map<HoleSchema, string[]>();
  for (const c of candidates) {
    const path = joinPath(source.gridDir, c.name);
    if (!/\.csv$/i.test(c.name) || listed.has(path)) continue;
    const schema = findHoleSchema(schemas, [csvHeader(c.text)]);
    if (!schema) continue;
    bySchema.set(schema, [...(bySchema.get(schema) ?? []), c.name]);
  }
  const holes: HoleSetLayout[] = [];
  const used = new Set<string>();
  for (const [schema, names] of bySchema) {
    const base = schema.id.replace(/[^a-z0-9_]+/g, '_');
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
    taken.add(id);
    holes.push({ id, label: schema.title, files: names.map((n) => joinPath(source.gridDir, n)), schema: schema.id });
    for (const n of names) used.add(n);
  }
  return { holes, used };
}

async function scan(files: DatasetFiles, source: SourceLayout, schemas: readonly HoleSchema[]): Promise<ResolvedDataset> {
  const label = files.label ?? ((p: string) => p);
  if (source.gridDir !== '.' && !(await files.exists(source.gridDir))) {
    throw new Error(`${label(source.gridDir)}: grid directory not found`);
  }
  const names = (await files.list(source.gridDir)).filter(isCandidateFile);
  const candidates = await Promise.all(
    names.map(async (name) => ({ name, text: await files.readText(joinPath(source.gridDir, name)) })),
  );
  const found = discoverHoleSets(candidates, source, schemas);
  const withHoles = found.holes.length ? { ...source, holes: [...(source.holes ?? []), ...found.holes] } : source;
  return resolveLayout(
    withHoles,
    candidates.filter((c) => !found.used.has(c.name)),
  );
}

/**
 * Resolves a dataset to a fully listed layout: a `layout.json` with surfaces is used as is,
 * one without scans `gridDir`, and with no `layout.json` the root's single `.prj` is used and
 * the root itself is scanned.
 */
export async function resolveDatasetLayout(files: DatasetFiles, holeSchemas: readonly HoleSchema[] = HOLE_SCHEMAS): Promise<ResolvedDataset> {
  const label = files.label ?? ((p: string) => p);
  if (await files.exists(LAYOUT_FILE)) {
    const path = label(LAYOUT_FILE);
    const source = parseSourceLayout(await files.readText(LAYOUT_FILE), path);
    if (source.surfaces) return { layout: validateLayout(source, path), skipped: [] };
    return scan(files, source, holeSchemas);
  }
  const prjs = (await files.list('.')).filter((n) => /\.prj$/i.test(n) && !n.startsWith('.'));
  if (prjs.length !== 1) {
    const found = prjs.length ? `found ${prjs.length} .prj files (${prjs.join(', ')})` : 'found no .prj file';
    throw new Error(`${label('.')}: no ${LAYOUT_FILE}, and ${found}; add a ${LAYOUT_FILE} or keep exactly one .prj at the top level`);
  }
  return scan(files, { gridDir: '.', prjPath: prjs[0] }, holeSchemas);
}
