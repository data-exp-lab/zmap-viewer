import { createHash } from 'node:crypto';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

/**
 * Desktop scene files (`.zmapscene`): a saved view plus a pointer to the dataset folder it was
 * made with. The pointer lives only here, in the main process: the view inside is the viewer
 * document unchanged, which never names a file, and the page never sees a path.
 *
 * A scene file is untrusted input (anyone can hand one over), so reading it checks its shape and
 * size, and the page validates the view as it does any saved view.
 */
export const SCENE_FORMAT = 'zmap-viewer-scene';
export const SCENE_VERSION = 1;
export const SCENE_EXTENSION = 'zmapscene';
/** A view is at most 1 MB (src/model/viewFile.ts); the pointer adds little. */
export const MAX_SCENE_BYTES = 1_100_000;
const MAX_PATH = 4096;
const MAX_SURFACES = 1000;

/** Enough to tell whether a folder still holds the dataset a scene was saved with. */
export interface Fingerprint {
  surfaceIds: string[];
  layoutSha256: string;
}

export interface DatasetPointer {
  /** Absolute path when saved. */
  path: string;
  /** From the scene file's folder, with `/` separators: tried first, so a moved project still opens. */
  relativePath: string;
  fingerprint: Fingerprint;
}

export interface SceneFile {
  format: typeof SCENE_FORMAT;
  version: typeof SCENE_VERSION;
  dataset: DatasetPointer | null;
  view: unknown;
}

export function fingerprint(layoutJson: string, surfaceIds: readonly string[]): Fingerprint {
  return { surfaceIds: [...surfaceIds].sort(), layoutSha256: createHash('sha256').update(layoutJson).digest('hex') };
}

/** The text of a scene file at `scenePath` holding view `viewJson` (as the page serialized it). */
export function sceneText(viewJson: string, dataset: { dir: string; fingerprint: Fingerprint } | null, scenePath: string): string {
  const view: unknown = JSON.parse(viewJson);
  let pointer: DatasetPointer | null = null;
  if (dataset) {
    const rel = relative(dirname(resolve(scenePath)), dataset.dir);
    // Across Windows drives there is no relative path: keep the absolute one.
    const relativePath = isAbsolute(rel) ? rel : rel.split(sep).join('/') || '.';
    pointer = { path: dataset.dir, relativePath, fingerprint: dataset.fingerprint };
  }
  const scene: SceneFile = { format: SCENE_FORMAT, version: SCENE_VERSION, dataset: pointer, view };
  const text = JSON.stringify(scene, null, 2) + '\n';
  if (Buffer.byteLength(text) > MAX_SCENE_BYTES) throw new Error(`the scene is larger than ${MAX_SCENE_BYTES} bytes`);
  return text;
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isPath = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= MAX_PATH && !x.includes('\0');

function readPointer(x: unknown): DatasetPointer {
  if (!isObject(x)) throw new Error('dataset must be an object');
  const { path, relativePath, fingerprint: fp } = x;
  if (!isPath(path) || !isAbsolute(path)) throw new Error('dataset.path must be an absolute path');
  if (!isPath(relativePath)) throw new Error('dataset.relativePath must be a path');
  if (!isObject(fp) || !Array.isArray(fp.surfaceIds) || typeof fp.layoutSha256 !== 'string') throw new Error('dataset.fingerprint is malformed');
  const ids = fp.surfaceIds;
  if (ids.length > MAX_SURFACES || !ids.every((id): id is string => typeof id === 'string' && id.length <= 256)) {
    throw new Error('dataset.fingerprint.surfaceIds is malformed');
  }
  if (!/^[0-9a-f]{64}$/.test(fp.layoutSha256)) throw new Error('dataset.fingerprint.layoutSha256 is malformed');
  return { path, relativePath, fingerprint: { surfaceIds: ids, layoutSha256: fp.layoutSha256 } };
}

/**
 * Reads a scene file, or a plain saved view (`view.json`, which has no dataset). Returns the view
 * as JSON text for the page to validate, and the dataset pointer if there is one.
 */
export function readScene(text: string): { viewJson: string; dataset: DatasetPointer | null } {
  if (Buffer.byteLength(text) > MAX_SCENE_BYTES) throw new Error(`larger than ${MAX_SCENE_BYTES} bytes`);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('not JSON');
  }
  if (!isObject(raw)) throw new Error('not a scene or a saved view');
  if (raw.format !== SCENE_FORMAT) return { viewJson: JSON.stringify(raw), dataset: null };
  if (raw.version !== SCENE_VERSION) throw new Error(`scene version ${JSON.stringify(raw.version)} is not supported`);
  const extra = Object.keys(raw).filter((k) => !['format', 'version', 'dataset', 'view'].includes(k));
  if (extra.length) throw new Error(`unknown key ${JSON.stringify(extra[0])}`);
  if (!isObject(raw.view)) throw new Error('view must be an object');
  return { viewJson: JSON.stringify(raw.view), dataset: raw.dataset === null ? null : readPointer(raw.dataset) };
}

/** Where to look for a scene's dataset, in order: relative to the scene file, then the saved absolute path. */
export function candidateDirs(pointer: DatasetPointer, scenePath: string): string[] {
  const fromScene = resolve(dirname(resolve(scenePath)), pointer.relativePath.replaceAll('\\', '/'));
  return [...new Set([fromScene, resolve(pointer.path)])];
}

/** Surfaces the scene was saved with that the folder no longer has (empty: it is the same dataset, as far as the view cares). */
export function missingSurfaces(saved: Fingerprint, found: Fingerprint): string[] {
  const now = new Set(found.surfaceIds);
  return saved.surfaceIds.filter((id) => !now.has(id));
}
