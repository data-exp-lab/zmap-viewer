import type { SkippedFile } from './autoLayout.ts';
import { encodePath, type Fetch } from './dataset.ts';
import { blobResponse } from './range.ts';
import { LAYOUT_FILE, type DatasetLayout } from './layout.ts';
import type { DatasetFiles } from './resolveDataset.ts';

/** Where a scene's dataset comes from: the served one by default, or dropped files behind `fetch`. */
export interface DataSource {
  baseUrl: string;
  fetch?: Fetch;
  /** Files in a scanned folder that the viewer does not read. */
  skipped?: SkippedFile[];
}

/** Base URL the dropped-files fetch serves; nothing real lives here. */
export const DROPPED_BASE_URL = 'dropped://dataset/';

/** Drops the leading folder name: `mydata/grids/a.dat` becomes `grids/a.dat`. */
export function stripRoot(path: string): string {
  return path.split('/').filter(Boolean).slice(1).join('/');
}

/** Files from an `<input webkitdirectory>`, keyed by path relative to the picked folder. */
export function filesFromInput(files: Iterable<File>): Map<string, File> {
  const map = new Map<string, File>();
  for (const file of files) {
    const rel = stripRoot(file.webkitRelativePath);
    if (rel) map.set(rel, file);
  }
  return map;
}

/** The parts of the File System Entries API used here. */
export interface FsEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
}
export interface FsFileEntry extends FsEntry {
  file(success: (file: File) => void, failure: (err: unknown) => void): void;
}
export interface FsDirectoryEntry extends FsEntry {
  createReader(): { readEntries(success: (entries: FsEntry[]) => void, failure: (err: unknown) => void): void };
}

async function readAllEntries(dir: FsDirectoryEntry): Promise<FsEntry[]> {
  const reader = dir.createReader();
  const all: FsEntry[] = [];
  // readEntries returns batches; an empty batch means the end.
  for (;;) {
    const batch = await new Promise<FsEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (batch.length === 0) return all;
    all.push(...batch);
  }
}

async function walk(entry: FsEntry, path: string, out: Map<string, File>): Promise<void> {
  if (entry.isFile) {
    out.set(path, await new Promise<File>((resolve, reject) => (entry as FsFileEntry).file(resolve, reject)));
    return;
  }
  if (!entry.isDirectory) return;
  for (const child of await readAllEntries(entry as FsDirectoryEntry)) {
    await walk(child, path ? `${path}/${child.name}` : child.name, out);
  }
}

/** Files under a dropped directory entry, keyed relative to it. */
export async function filesFromDirectoryEntry(root: FsDirectoryEntry): Promise<Map<string, File>> {
  const out = new Map<string, File>();
  await walk(root, '', out);
  return out;
}

/** Thrown when a drop is not a single folder. */
export class NotAFolderError extends Error {}

export interface DropItem {
  kind: string;
  webkitGetAsEntry(): FsEntry | null;
}

/** The folder in a drop. Call this synchronously in the drop handler: items are only valid until the first await. */
export function filesFromDrop(items: ArrayLike<DropItem>): Promise<Map<string, File>> {
  const entries = Array.from(items)
    .filter((i) => i.kind === 'file')
    .map((i) => i.webkitGetAsEntry());
  const [entry] = entries;
  if (entries.length !== 1 || !entry) {
    return Promise.reject(new NotAFolderError(entries.length > 1 ? 'Drop a single folder.' : 'Drop a dataset folder.'));
  }
  if (!entry.isDirectory) {
    return Promise.reject(new NotAFolderError(`"${entry.name}" is a file: drop the dataset folder instead.`));
  }
  return filesFromDirectoryEntry(entry as FsDirectoryEntry);
}

const dirOf = (p: string): string => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '.');
const normalize = (p: string): string => p.replace(/^\.\//, '').replace(/\/+$/, '');

export function datasetFilesFromMap(files: Map<string, File>, rootName = 'dropped folder'): DatasetFiles {
  return {
    async list(dir) {
      const d = normalize(dir) || '.';
      return [...files.keys()].filter((p) => dirOf(p) === d).map((p) => p.slice(p.lastIndexOf('/') + 1));
    },
    async readText(path) {
      const file = files.get(normalize(path));
      if (!file) throw new Error(`${path}: not found in ${rootName}`);
      return file.text();
    },
    async readBytes(path) {
      const file = files.get(normalize(path));
      if (!file) throw new Error(`${path}: not found in ${rootName}`);
      return file.arrayBuffer();
    },
    async readRange(path, start, length) {
      const file = files.get(normalize(path));
      if (!file) throw new Error(`${path}: not found in ${rootName}`);
      return new Uint8Array(await file.slice(start, start + length).arrayBuffer());
    },
    async exists(path) {
      const p = normalize(path);
      if (p === '.' || p === '') return files.size > 0;
      return files.has(p) || [...files.keys()].some((k) => k.startsWith(`${p}/`));
    },
    label: (p) => (p === '.' ? rootName : `${rootName}/${p}`),
  };
}

/**
 * A fetch serving the resolved layout as `layout.json` and the dropped files under `baseUrl`;
 * every other URL goes to `fallback`.
 */
export function droppedFetch(
  files: Map<string, File>,
  layout: DatasetLayout,
  baseUrl: string = DROPPED_BASE_URL,
  fallback: Fetch = (url, init) => fetch(url, init),
): Fetch {
  const byUrl = new Map<string, File>();
  for (const [path, file] of files) byUrl.set(`${baseUrl}${encodePath(path)}`, file);
  return async (url, init) => {
    if (!url.startsWith(baseUrl)) return fallback(url, init);
    const rel = url.slice(baseUrl.length).replace(/^(\.\/)+/, '');
    if (rel === LAYOUT_FILE) return new Response(JSON.stringify(layout));
    const file = byUrl.get(`${baseUrl}${rel}`);
    return file ? blobResponse(file, init?.headers?.Range ?? init?.headers?.range) : new Response(null, { status: 404 });
  };
}
