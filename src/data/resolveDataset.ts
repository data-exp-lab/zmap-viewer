import { isCandidateFile, resolveLayout, type CandidateFile, type ScanLayout, type SkippedFile } from './autoLayout.ts';
import { isEmptyLayout, LAYOUT_FILE, parseSourceLayout, validateLayout, type DatasetLayout, type HoleSetLayout } from './layout.ts';
import { csvHeader, findHoleSchema, HOLE_SCHEMAS, type HoleSchema } from '@data-exp-lab/formats';
import { auxXmlCrs } from '@data-exp-lab/geo';
import { freeId } from '../model/ids.ts';
import { scanShapefiles, type ScanOptions } from './shapefileScan.ts';

/** Read access to a dataset directory. Paths use forward slashes and are relative to the dataset root ('.' is the root). */
export interface DatasetFiles {
  /** Names of the regular files directly in `dir`. */
  list(dir: string): Promise<string[]>;
  /** Text of a file. Rejects if it is missing. */
  readText(path: string): Promise<string>;
  /** Bytes of a file, for binary grids (GeoTIFF, Surfer); without it only text grids are found. */
  readBytes?(path: string): Promise<ArrayBuffer>;
  /** Up to `length` bytes of a file from `start`; without it a folder's shapefiles are not looked for. */
  readRange?(path: string, start: number, length: number): Promise<Uint8Array>;
  exists(path: string): Promise<boolean>;
  /** How to show `path` in error messages (e.g. the full disk path). Defaults to `path`. */
  label?(path: string): string;
}

export interface ResolvedDataset {
  layout: DatasetLayout;
  /** Files in a scanned directory that the viewer does not read. */
  skipped: SkippedFile[];
}

const joinPath = (dir: string, name: string): string => (dir === '.' || dir === '' ? name : `${dir.replace(/\/+$/, '')}/${name}`);

/**
 * CSV tables in a scanned directory that a hole schema recognises, as one hole set per schema.
 * Tables a layout already lists are left alone.
 */
export function discoverHoleSets(
  candidates: readonly { name: string; text: string }[],
  source: ScanLayout,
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
    const id = freeId(base, taken);
    taken.add(id);
    holes.push({ id, label: schema.title, files: names.map((n) => joinPath(source.gridDir, n)), schema: schema.id });
    for (const n of names) used.add(n);
  }
  return { holes, used };
}

const stemOf = (name: string): string => name.replace(/\.[^.]*$/, '');

/** `.prj` files named for another file in the list (`a.asc.prj` or `a.prj` beside `a.asc`): one grid's CRS, not the scene's. */
export function sidecarPrjs(names: readonly string[]): Set<string> {
  const others = new Set(names.filter((n) => !/\.prj$/i.test(n)).flatMap((n) => [n, stemOf(n)]));
  return new Set(names.filter((n) => /\.prj$/i.test(n) && others.has(stemOf(n))));
}

async function scan(files: DatasetFiles, source: ScanLayout, schemas: readonly HoleSchema[], shapefiles?: ScanOptions): Promise<ResolvedDataset> {
  const label = files.label ?? ((p: string) => p);
  if (source.gridDir !== '.' && !(await files.exists(source.gridDir))) {
    throw new Error(`${label(source.gridDir)}: grid directory not found`);
  }
  const all = await files.list(source.gridDir);
  const names = all.filter(isCandidateFile);
  const at = (name: string): string => joinPath(source.gridDir, name);
  const isTable = (name: string): boolean => /\.(csv|tsv)$/i.test(name);
  const tables = await Promise.all(names.filter(isTable).map(async (name) => ({ name, text: await files.readText(at(name)) })));
  const grids: CandidateFile[] = await Promise.all(
    names
      .filter((n) => !isTable(n))
      .map(async (name) => (files.readBytes ? { name, bytes: await files.readBytes(at(name)) } : { name, text: await files.readText(at(name)) })),
  );
  const present = new Set(all);
  const sidecarText = new Map<string, string>();
  for (const name of names) {
    for (const prj of [`${name}.prj`, `${stemOf(name)}.prj`]) {
      if (prj !== source.prjPath && present.has(prj) && !sidecarText.has(name)) sidecarText.set(name, (await files.readText(at(prj))).trim());
    }
    if (!sidecarText.has(name) && present.has(`${name}.aux.xml`)) {
      const crs = auxXmlCrs(await files.readText(at(`${name}.aux.xml`)));
      if (crs) sidecarText.set(name, crs);
    }
  }
  const found = discoverHoleSets(tables, source, schemas);
  const withHoles = found.holes.length ? { ...source, holes: [...(source.holes ?? []), ...found.holes] } : source;
  const shp =
    shapefiles && files.readRange
      ? await scanShapefiles(all, (name, start, length) => files.readRange!(at(name), start, length), shapefiles)
      : { shapefiles: [], skipped: [] };
  let resolved: ResolvedDataset;
  try {
    resolved = await resolveLayout(
      withHoles,
      [...tables.filter((c) => !found.used.has(c.name)), ...grids],
      (name) => sidecarText.get(name),
      shp.shapefiles,
    );
  } catch (err) {
    if (!shp.skipped.length || !(err instanceof Error)) throw err;
    throw new Error(err.message + shp.skipped.map((s) => `\n  ${s.name}: ${s.error}`).join(''));
  }
  return { layout: resolved.layout, skipped: [...resolved.skipped, ...shp.skipped] };
}

export interface ResolveOptions extends ScanOptions {
  holeSchemas?: readonly HoleSchema[];
}

/**
 * Resolves a dataset to a fully listed layout: a `layout.json` with surfaces is used as is,
 * one without scans `gridDir`, and with no `layout.json` the root itself is scanned, with the
 * root's single `.prj` (one not named for a file beside it) or else the grids' own CRS. Only that
 * last case looks for shapefiles; `largeMeshes` is for callers that answer byte ranges and have
 * workers to read them with.
 */
export async function resolveDatasetLayout(files: DatasetFiles, { holeSchemas = HOLE_SCHEMAS, largeMeshes = false }: ResolveOptions = {}): Promise<ResolvedDataset> {
  const label = files.label ?? ((p: string) => p);
  if (await files.exists(LAYOUT_FILE)) {
    const path = label(LAYOUT_FILE);
    const source = parseSourceLayout(await files.readText(LAYOUT_FILE), path);
    if (source.surfaces || isEmptyLayout(source)) return { layout: validateLayout({ ...source, surfaces: source.surfaces ?? [] }, path), skipped: [] };
    return scan(files, source as ScanLayout, holeSchemas);
  }
  const top = (await files.list('.')).filter((n) => !n.startsWith('.'));
  const sidecars = sidecarPrjs(top);
  const prjs = top.filter((n) => /\.prj$/i.test(n) && !sidecars.has(n));
  if (prjs.length > 1) {
    throw new Error(`${label('.')}: no ${LAYOUT_FILE}, and found ${prjs.length} .prj files (${prjs.join(', ')}); add a ${LAYOUT_FILE} or keep exactly one .prj at the top level`);
  }
  // Without a .prj, the scene takes the CRS the grids name (in their files, or in a .prj beside each).
  return scan(files, prjs.length ? { gridDir: '.', prjPath: prjs[0] } : { gridDir: '.' }, holeSchemas, { largeMeshes });
}
