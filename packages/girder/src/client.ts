/**
 * The parts of Girder 5's REST API (`/api/v1`) the viewer uses. Every response is untrusted: ids
 * are checked, bodies are size-capped, and shapes are read field by field. Credentials are the
 * caller's business: pass a token, or a `fetch` that adds one (see `withGirderToken`).
 */
import type { Fetch, FetchInit } from '@data-exp-lab/core';

/** Largest JSON response read, in bytes. */
export const MAX_JSON_BYTES = 20 * 1024 * 1024;
/** Most results asked for in one page. */
export const MAX_PAGE = 1000;

const ID = /^[0-9a-f]{24}$/;

export type ParentType = 'collection' | 'folder' | 'user';

export interface GirderResource {
  _id: string;
  name: string;
  description: string;
  meta: Record<string, unknown>;
  updated?: string;
}
export interface GirderItem extends GirderResource {
  folderId: string;
}
export interface GirderFolder extends GirderResource {
  parentId: string;
  parentCollection: ParentType;
  public?: boolean;
}
export interface GirderFile {
  _id: string;
  itemId: string;
  name: string;
  size: number;
  mimeType?: string;
}
export interface GirderUser {
  _id: string;
  login: string;
}
export interface GirderCollection {
  _id: string;
  name: string;
  description: string;
}

export interface SearchOptions {
  mode?: string;
  types?: ('item' | 'folder' | 'collection')[];
  parentType?: ParentType;
  parentId?: string;
  limit?: number;
  offset?: number;
}
export interface SearchResults {
  item: GirderItem[];
  folder: GirderFolder[];
  collection: GirderCollection[];
}

export class GirderError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'GirderError';
    this.status = status;
  }
}

/** Girder's answer when a search mode is not registered. */
export function isUnknownSearchMode(e: unknown): boolean {
  return e instanceof GirderError && e.status === 400 && /search mode/i.test(e.message);
}

export function checkId(id: unknown, what = 'id'): string {
  if (typeof id !== 'string' || !ID.test(id)) throw new GirderError(0, `girder: bad ${what}`);
  return id;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 10_000): string => (typeof v === 'string' ? v.slice(0, max) : '');

function resource(v: unknown): GirderResource {
  if (!isRecord(v)) throw new GirderError(0, 'girder: bad resource');
  return {
    _id: checkId(v._id),
    name: str(v.name, 1000),
    description: str(v.description),
    meta: isRecord(v.meta) ? v.meta : {},
    ...(typeof v.updated === 'string' ? { updated: v.updated } : {}),
  };
}
export function readItem(v: unknown): GirderItem {
  return { ...resource(v), folderId: checkId((v as Record<string, unknown>).folderId, 'folderId') };
}
export function readFolder(v: unknown): GirderFolder {
  const r = v as Record<string, unknown>;
  const pc = r.parentCollection;
  if (pc !== 'collection' && pc !== 'folder' && pc !== 'user') throw new GirderError(0, 'girder: bad folder parent');
  return { ...resource(v), parentId: checkId(r.parentId, 'parentId'), parentCollection: pc, ...(typeof r.public === 'boolean' ? { public: r.public } : {}) };
}
function readFile(v: unknown): GirderFile {
  if (!isRecord(v)) throw new GirderError(0, 'girder: bad file');
  return {
    _id: checkId(v._id),
    itemId: checkId(v.itemId, 'itemId'),
    name: str(v.name, 1000),
    size: typeof v.size === 'number' && v.size >= 0 ? v.size : 0,
    ...(typeof v.mimeType === 'string' ? { mimeType: v.mimeType.slice(0, 200) } : {}),
  };
}
function readCollection(v: unknown): GirderCollection {
  const r = resource(v);
  return { _id: r._id, name: r.name, description: r.description };
}
function list<T>(v: unknown, read: (x: unknown) => T): T[] {
  if (!Array.isArray(v)) throw new GirderError(0, 'girder: expected a list');
  const out: T[] = [];
  for (const x of v.slice(0, MAX_PAGE)) {
    try {
      out.push(read(x));
    } catch {
      // A malformed entry is skipped; the rest of the page is still useful.
    }
  }
  return out;
}

export interface GirderClientOptions {
  /** The API root, e.g. `https://girder.example.org/api/v1`. */
  apiRoot: string;
  fetch: Fetch;
  /** Sent as `Girder-Token`. Leave it out when `fetch` adds credentials itself. */
  token?: string;
}

export class GirderClient {
  readonly apiRoot: string;
  private readonly fetchFn: Fetch;
  private token: string | undefined;

  constructor(opts: GirderClientOptions) {
    const root = new URL(opts.apiRoot);
    if (root.protocol !== 'https:' && root.protocol !== 'http:') throw new GirderError(0, 'girder: the API root must be http(s)');
    this.apiRoot = root.href.replace(/\/+$/, '');
    this.fetchFn = opts.fetch;
    this.token = opts.token;
  }

  setToken(token: string | undefined): void {
    this.token = token;
  }

  url(path: string, params: Record<string, string | number | undefined> = {}): string {
    const u = new URL(`${this.apiRoot}/${path.replace(/^\/+/, '')}`);
    for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, String(v));
    return u.href;
  }

  /** Where a file's bytes are; answers range requests. Needs the token in a header to read. */
  downloadUrl(fileId: string): string {
    return this.url(`file/${checkId(fileId)}/download`);
  }

  headers(extra: Record<string, string> = {}): Record<string, string> {
    return { ...(this.token ? { 'Girder-Token': this.token } : {}), ...extra };
  }

  async request(method: string, path: string, params: Record<string, string | number | undefined> = {}, init: Omit<FetchInit, 'method'> = {}): Promise<unknown> {
    const res = await this.fetchFn(this.url(path, params), { ...init, method, headers: this.headers(init.headers) });
    const text = await readCapped(res);
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      if (res.ok) throw new GirderError(res.status, 'girder: the response is not JSON');
    }
    if (!res.ok) {
      const message = isRecord(body) && typeof body.message === 'string' ? body.message.slice(0, 500) : `HTTP ${res.status}`;
      throw new GirderError(res.status, message);
    }
    return body;
  }

  /** Parameters sent as a form body, for those Girder reads from the form (metadata can be long). */
  form(method: string, path: string, params: Record<string, string | number | undefined>): Promise<unknown> {
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined) body.set(k, String(v));
    return this.request(method, path, {}, { body: body.toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  }

  /** The signed-in user, or null when there is none. */
  async me(): Promise<GirderUser | null> {
    const v = await this.request('GET', 'user/me');
    if (!isRecord(v)) return null;
    return { _id: checkId(v._id), login: str(v.login, 200) };
  }

  /** A token for an API key. Its scopes are the key's, set when the key was made (e.g. `core.data.read`). */
  async tokenFromApiKey(key: string, days?: number): Promise<string> {
    const v = await this.form('POST', 'api_key/token', { key, duration: days });
    const token = isRecord(v) && isRecord(v.authToken) ? v.authToken.token : undefined;
    if (typeof token !== 'string' || !token) throw new GirderError(0, 'girder: no token in the answer');
    return token;
  }

  async search(q: string, opts: SearchOptions = {}): Promise<SearchResults> {
    if (Boolean(opts.parentType) !== Boolean(opts.parentId)) throw new GirderError(0, 'girder: parentType and parentId go together');
    const v = await this.request('GET', 'resource/search', {
      q,
      mode: opts.mode ?? 'text',
      types: JSON.stringify(opts.types ?? ['item']),
      parentType: opts.parentType,
      parentId: opts.parentId ? checkId(opts.parentId) : undefined,
      limit: Math.min(opts.limit ?? 50, MAX_PAGE),
      offset: opts.offset ?? 0,
    });
    const r = isRecord(v) ? v : {};
    return {
      item: r.item ? list(r.item, readItem) : [],
      folder: r.folder ? list(r.folder, readFolder) : [],
      collection: r.collection ? list(r.collection, readCollection) : [],
    };
  }

  async getItem(id: string): Promise<GirderItem> {
    return readItem(await this.request('GET', `item/${checkId(id)}`));
  }

  async listItems(folderId: string, opts: { name?: string; limit?: number; offset?: number } = {}): Promise<GirderItem[]> {
    const v = await this.request('GET', 'item', { folderId: checkId(folderId), name: opts.name, limit: Math.min(opts.limit ?? 50, MAX_PAGE), offset: opts.offset ?? 0 });
    return list(v, readItem);
  }

  async listFiles(itemId: string): Promise<GirderFile[]> {
    return list(await this.request('GET', `item/${checkId(itemId)}/files`, { limit: 100 }), readFile);
  }

  async listFolders(parentType: ParentType, parentId: string, opts: { name?: string; limit?: number; offset?: number } = {}): Promise<GirderFolder[]> {
    const v = await this.request('GET', 'folder', { parentType, parentId: checkId(parentId), name: opts.name, limit: Math.min(opts.limit ?? 50, MAX_PAGE), offset: opts.offset ?? 0 });
    return list(v, readFolder);
  }

  async getFolder(id: string): Promise<GirderFolder> {
    return readFolder(await this.request('GET', `folder/${checkId(id)}`));
  }

  async createFolder(parentType: ParentType, parentId: string, name: string, opts: { description?: string; reuseExisting?: boolean; metadata?: Record<string, unknown> } = {}): Promise<GirderFolder> {
    const v = await this.form('POST', 'folder', {
      parentType,
      parentId: checkId(parentId),
      name,
      description: opts.description,
      reuseExisting: opts.reuseExisting ? 'true' : undefined,
      metadata: opts.metadata ? JSON.stringify(opts.metadata) : undefined,
    });
    return readFolder(v);
  }

  async createItem(folderId: string, name: string, opts: { description?: string; reuseExisting?: boolean; metadata?: Record<string, unknown> } = {}): Promise<GirderItem> {
    const v = await this.form('POST', 'item', {
      folderId: checkId(folderId),
      name,
      description: opts.description,
      reuseExisting: opts.reuseExisting ? 'true' : undefined,
      metadata: opts.metadata ? JSON.stringify(opts.metadata) : undefined,
    });
    return readItem(v);
  }

  async setItemMetadata(itemId: string, metadata: Record<string, unknown>): Promise<GirderItem> {
    return readItem(await this.request('PUT', `item/${checkId(itemId)}/metadata`, {}, { body: JSON.stringify(metadata), headers: { 'Content-Type': 'application/json' } }));
  }

  async deleteItem(itemId: string): Promise<void> {
    await this.request('DELETE', `item/${checkId(itemId)}`);
  }

  /** Uploads a whole file into an item in one request (Girder takes the first chunk in the body). */
  async uploadFile(itemId: string, name: string, bytes: Uint8Array<ArrayBuffer> | string, mimeType = 'application/octet-stream'): Promise<GirderFile> {
    const body = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
    const v = await this.request(
      'POST',
      'file',
      { parentType: 'item', parentId: checkId(itemId), name, size: body.byteLength, mimeType },
      { body, headers: { 'Content-Type': mimeType } },
    );
    // A whole-file upload returns the file; a partial one returns the upload, which we never leave open.
    if (isRecord(v) && v._modelType === 'upload') throw new GirderError(0, 'girder: the upload did not complete');
    return readFile(v);
  }

  /** Fetches a file's bytes, with the token; `init` may ask for a range. */
  fetchFile(fileId: string, init: FetchInit = {}): Promise<Response> {
    return this.fetchFn(this.downloadUrl(fileId), { ...init, headers: this.headers(init.headers) });
  }

  /** Reads a file whole, as text. For small files: views, layouts, metadata. */
  async readText(fileId: string, maxBytes = MAX_JSON_BYTES): Promise<string> {
    const res = await this.fetchFile(fileId);
    if (!res.ok) throw new GirderError(res.status, `girder: download failed (HTTP ${res.status})`);
    return readCapped(res, maxBytes);
  }

  async collections(opts: { limit?: number; offset?: number } = {}): Promise<GirderCollection[]> {
    return list(await this.request('GET', 'collection', { limit: Math.min(opts.limit ?? 50, MAX_PAGE), offset: opts.offset ?? 0 }), readCollection);
  }
}

async function readCapped(res: Response, max = MAX_JSON_BYTES): Promise<string> {
  const declared = Number(res.headers.get('Content-Length'));
  if (Number.isFinite(declared) && declared > max) throw new GirderError(res.status, 'girder: the response is too large');
  const text = await res.text();
  if (text.length > max) throw new GirderError(res.status, 'girder: the response is too large');
  return text;
}

/**
 * A `fetch` that adds the Girder token to requests for one API root, and to nothing else: asset
 * URLs come from the server, and a token must not follow them to other hosts.
 */
export function withGirderToken(fetchFn: Fetch, apiRoot: string, token: () => string | undefined): Fetch {
  const root = new URL(apiRoot);
  const prefix = root.href.replace(/\/+$/, '') + '/';
  return (url, init) => {
    const t = token();
    const u = new URL(url);
    if (!t || u.origin !== root.origin || !u.href.startsWith(prefix)) return fetchFn(url, init);
    return fetchFn(url, { ...init, headers: { ...init?.headers, 'Girder-Token': t } });
  };
}
