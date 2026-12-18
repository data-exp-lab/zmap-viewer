/**
 * A Girder folder read as a dataset: the dataset loader asks for paths under a base URL
 * (`layout.json`, `surfaces/top.zmap`), and this `Fetch` finds each in the folder tree: folders
 * by name, then the item, then its file. Files are fetched with the client's token, ranges
 * included; other URLs go to `fallback`.
 */
import type { Fetch } from '@data-exp-lab/core';
import { checkId, type GirderClient } from './client.ts';

const SCHEME = 'girder-folder:';

/** The base URL to give the dataset loader for a folder. */
export function girderDatasetBase(folderId: string): string {
  return `${SCHEME}${checkId(folderId)}/`;
}

export function isGirderDatasetBase(url: string): boolean {
  return url.startsWith(SCHEME);
}

export function girderFolderFetch(client: GirderClient, fallback: Fetch): Fetch {
  // Folder lookups are shared between files: a layout lists many files in few folders.
  const folders = new Map<string, Promise<string | null>>();
  const folderAt = (root: string, names: string[]): Promise<string | null> => {
    const key = [root, ...names].join('/');
    let found = folders.get(key);
    if (!found) {
      found = names.length === 0 ? Promise.resolve(root) : folderAt(root, names.slice(0, -1)).then(async (parent) => (parent ? ((await client.listFolders('folder', parent, { name: names.at(-1)!, limit: 1 }))[0]?._id ?? null) : null));
      found.catch(() => folders.delete(key));
      folders.set(key, found);
    }
    return found;
  };

  return async (url, init) => {
    if (!isGirderDatasetBase(url)) return fallback(url, init);
    const [root, ...rest] = url.slice(SCHEME.length).split('/');
    checkId(root, 'folder id');
    const names = rest.map((s) => decodeURIComponent(s));
    if (!names.length || names.some((n) => !n || n === '.' || n === '..')) return new Response('bad path', { status: 400 });
    const folder = await folderAt(root, names.slice(0, -1));
    const name = names.at(-1)!;
    const item = folder ? (await client.listItems(folder, { name, limit: 1 }))[0] : undefined;
    if (!item) return new Response('not found', { status: 404 });
    const files = await client.listFiles(item._id);
    const file = files.length === 1 ? files[0] : files.find((f) => f.name === name);
    if (!file) return new Response('not found', { status: 404 });
    return client.fetchFile(file._id, { headers: init?.headers, signal: init?.signal });
  };
}
