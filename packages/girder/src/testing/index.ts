/**
 * An in-memory Girder 5, for tests: the REST calls the viewer makes, with users, tokens, folder
 * access (items take their folder's), metadata, whole-file uploads and range downloads. It
 * answers like Girder (JSON bodies, `{message}` errors, 400 for an unknown search mode), and is
 * deliberately small: what it does not implement answers 501.
 */
import type { Fetch, FetchInit } from '@data-exp-lab/core';

type Id = string;
interface User {
  _id: Id;
  login: string;
  admin: boolean;
}
interface Collection {
  _id: Id;
  name: string;
  description: string;
  public: boolean;
  readers: Set<Id>;
  writers: Set<Id>;
}
interface Folder {
  _id: Id;
  name: string;
  description: string;
  parentCollection: 'collection' | 'folder' | 'user';
  parentId: Id;
  public: boolean;
  readers: Set<Id>;
  writers: Set<Id>;
  meta: Record<string, unknown>;
}
interface Item {
  _id: Id;
  name: string;
  description: string;
  folderId: Id;
  meta: Record<string, unknown>;
  updated: string;
}
interface File {
  _id: Id;
  itemId: Id;
  name: string;
  mimeType: string;
  bytes: Uint8Array;
}

/** A registered search mode: gets the query and the items the user can read, returns matches. */
export type FakeSearchMode = (q: string, items: readonly ItemView[]) => ItemView[];
export type ItemView = Omit<Item, never>;

export interface FakeGirderOptions {
  /** Where the API is served; requests elsewhere answer 404. */
  apiRoot?: string;
}

const HEX = '0123456789abcdef';

export class FakeGirder {
  readonly apiRoot: string;
  readonly users = new Map<Id, User>();
  readonly collections = new Map<Id, Collection>();
  readonly folders = new Map<Id, Folder>();
  readonly items = new Map<Id, Item>();
  readonly files = new Map<Id, File>();
  readonly tokens = new Map<string, Id>();
  readonly apiKeys = new Map<string, Id>();
  readonly modes = new Map<string, FakeSearchMode>();
  /** Every request, for asserting on what the client sent. */
  readonly log: { method: string; path: string; params: Record<string, string>; headers: Record<string, string> }[] = [];
  private seq = 0;
  private clock = Date.UTC(2026, 0, 1);

  constructor(opts: FakeGirderOptions = {}) {
    this.apiRoot = (opts.apiRoot ?? 'https://girder.test/api/v1').replace(/\/+$/, '');
  }

  private id(): Id {
    let n = ++this.seq;
    let s = '';
    for (let k = 0; k < 24; k++) {
      s = HEX[n % 16] + s;
      n = Math.floor(n / 16);
    }
    return s;
  }

  addUser(login: string, opts: { admin?: boolean } = {}): { user: User; token: string; apiKey: string; privateFolder: Id; publicFolder: Id } {
    const user: User = { _id: this.id(), login, admin: opts.admin ?? false };
    this.users.set(user._id, user);
    const token = `token-${login}`;
    const apiKey = `key-${login}`;
    this.tokens.set(token, user._id);
    this.apiKeys.set(apiKey, user._id);
    const privateFolder = this.addFolder({ type: 'user', id: user._id }, 'Private', { readers: [user._id], writers: [user._id] });
    const publicFolder = this.addFolder({ type: 'user', id: user._id }, 'Public', { public: true, readers: [user._id], writers: [user._id] });
    return { user, token, apiKey, privateFolder, publicFolder };
  }

  addCollection(name: string, opts: { public?: boolean; readers?: Id[]; writers?: Id[]; description?: string } = {}): Id {
    const c: Collection = { _id: this.id(), name, description: opts.description ?? '', public: opts.public ?? false, readers: new Set([...(opts.readers ?? []), ...(opts.writers ?? [])]), writers: new Set(opts.writers ?? []) };
    this.collections.set(c._id, c);
    return c._id;
  }

  addFolder(parent: { type: 'collection' | 'folder' | 'user'; id: Id }, name: string, opts: { public?: boolean; readers?: Id[]; writers?: Id[]; description?: string } = {}): Id {
    const inherited = parent.type === 'folder' ? this.folders.get(parent.id) : parent.type === 'collection' ? this.collections.get(parent.id) : undefined;
    const f: Folder = {
      _id: this.id(),
      name,
      description: opts.description ?? '',
      parentCollection: parent.type,
      parentId: parent.id,
      public: opts.public ?? inherited?.public ?? false,
      readers: new Set([...(opts.readers ?? inherited?.readers ?? []), ...(opts.writers ?? [])]),
      writers: new Set(opts.writers ?? inherited?.writers ?? []),
      meta: {},
    };
    this.folders.set(f._id, f);
    return f._id;
  }

  addItem(folderId: Id, name: string, opts: { meta?: Record<string, unknown>; description?: string; files?: { name: string; bytes: Uint8Array | string; mimeType?: string }[] } = {}): Id {
    const item: Item = { _id: this.id(), name, description: opts.description ?? '', folderId, meta: opts.meta ?? {}, updated: this.now() };
    this.items.set(item._id, item);
    for (const f of opts.files ?? []) this.addFile(item._id, f.name, f.bytes, f.mimeType);
    return item._id;
  }

  addFile(itemId: Id, name: string, bytes: Uint8Array | string, mimeType = 'application/octet-stream'): Id {
    const file: File = { _id: this.id(), itemId, name, mimeType, bytes: typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes };
    this.files.set(file._id, file);
    return file._id;
  }

  private now(): string {
    this.clock += 1000;
    return new Date(this.clock).toISOString();
  }

  private canRead(user: Id | undefined, f: Folder | Collection | undefined): boolean {
    if (!f) return false;
    if (user && this.users.get(user)?.admin) return true;
    return f.public || (user !== undefined && f.readers.has(user));
  }

  private canWrite(user: Id | undefined, f: Folder | Collection | undefined): boolean {
    if (!f || !user) return false;
    return this.users.get(user)?.admin === true || f.writers.has(user);
  }

  /** Whether `folderId` is `ancestor` or below it. */
  private within(folderId: Id, parentType: string, parentId: Id): boolean {
    for (let f = this.folders.get(folderId), depth = 0; f && depth < 100; depth++) {
      if (parentType === 'folder' && f._id === parentId) return true;
      if (f.parentCollection === parentType && f.parentId === parentId) return true;
      if (f.parentCollection !== 'folder') return false;
      f = this.folders.get(f.parentId);
    }
    return false;
  }

  private itemJson(i: Item) {
    return { _id: i._id, _modelType: 'item', name: i.name, description: i.description, folderId: i.folderId, meta: i.meta, updated: i.updated };
  }
  private folderJson(f: Folder) {
    return { _id: f._id, _modelType: 'folder', name: f.name, description: f.description, parentCollection: f.parentCollection, parentId: f.parentId, public: f.public, meta: f.meta };
  }
  private fileJson(f: File) {
    return { _id: f._id, _modelType: 'file', itemId: f.itemId, name: f.name, size: f.bytes.byteLength, mimeType: f.mimeType };
  }

  readonly fetch: Fetch = async (url: string, init?: FetchInit) => {
    try {
      return await this.handle(url, init);
    } catch (e) {
      if (e instanceof HttpError) return json({ message: e.message, type: 'rest' }, e.status);
      throw e;
    }
  };

  private async handle(url: string, init: FetchInit = {}): Promise<Response> {
    if (!url.startsWith(this.apiRoot + '/')) return new Response('not found', { status: 404 });
    const u = new URL(url);
    const method = (init.method ?? 'GET').toUpperCase();
    const headers = init.headers ?? {};
    const params: Record<string, string> = Object.fromEntries(u.searchParams);
    let raw: Uint8Array | null = null;
    if (init.body !== undefined) raw = await bodyBytes(init.body);
    const contentType = Object.entries(headers).find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '';
    if (raw && contentType.startsWith('application/x-www-form-urlencoded')) Object.assign(params, Object.fromEntries(new URLSearchParams(new TextDecoder().decode(raw))));
    const path = u.pathname.slice(new URL(this.apiRoot).pathname.length + 1).split('/').map(decodeURIComponent);
    this.log.push({ method, path: path.join('/'), params, headers });
    const token = Object.entries(headers).find(([k]) => k.toLowerCase() === 'girder-token')?.[1];
    const user = token ? this.tokens.get(token) : undefined;
    if (token && !user) throw new HttpError(401, 'Invalid token.');
    const route = `${method} ${path[0]}`;
    const id = path[1];
    const limit = Number(params.limit ?? 50) || 50;
    const offset = Number(params.offset ?? 0) || 0;
    const page = <T>(xs: T[]) => (limit > 0 ? xs.slice(offset, offset + limit) : xs.slice(offset));

    switch (route) {
      case 'GET user':
        if (id === 'me') return json(user ? { _id: user, _modelType: 'user', login: this.users.get(user)!.login } : null);
        break;
      case 'POST api_key':
        if (id === 'token') {
          const owner = this.apiKeys.get(params.key ?? '');
          if (!owner) throw new HttpError(400, 'Invalid API key.');
          const t = `token-from-key-${this.id()}`;
          this.tokens.set(t, owner);
          return json({ user: { _id: owner }, authToken: { token: t, expires: '2027-01-01T00:00:00Z', scope: ['core.data.read'] } });
        }
        break;
      case 'GET collection':
        return json(page([...this.collections.values()].filter((c) => this.canRead(user, c)).map((c) => ({ _id: c._id, _modelType: 'collection', name: c.name, description: c.description }))));
      case 'GET folder': {
        if (id) {
          const f = this.folders.get(id);
          if (!this.canRead(user, f)) throw new HttpError(id && f ? 403 : 400, 'Read access denied for folder.');
          return json(this.folderJson(f!));
        }
        const parentAccess = params.parentType === 'folder' ? this.folders.get(params.parentId) : params.parentType === 'collection' ? this.collections.get(params.parentId) : undefined;
        if (params.parentType !== 'user' && !this.canRead(user, parentAccess)) throw new HttpError(403, 'Read access denied.');
        const fs = [...this.folders.values()].filter((f) => f.parentCollection === params.parentType && f.parentId === params.parentId && (!params.name || f.name === params.name) && this.canRead(user, f));
        return json(page(fs).map((f) => this.folderJson(f)));
      }
      case 'POST folder': {
        const parentType = (params.parentType ?? 'folder') as Folder['parentCollection'];
        const parent = parentType === 'folder' ? this.folders.get(params.parentId) : parentType === 'collection' ? this.collections.get(params.parentId) : undefined;
        if (parentType === 'user' ? user !== params.parentId : !this.canWrite(user, parent)) throw new HttpError(403, 'Write access denied.');
        const existing = [...this.folders.values()].find((f) => f.parentCollection === parentType && f.parentId === params.parentId && f.name === params.name);
        if (existing) {
          if (params.reuseExisting === 'true') return json(this.folderJson(existing));
          throw new HttpError(400, 'A folder with that name already exists here.');
        }
        const fid = this.addFolder({ type: parentType, id: params.parentId }, params.name, { description: params.description });
        if (params.metadata) this.folders.get(fid)!.meta = JSON.parse(params.metadata);
        return json(this.folderJson(this.folders.get(fid)!));
      }
      case 'GET item': {
        if (id) {
          const it = this.items.get(id);
          if (!it || !this.canRead(user, this.folders.get(it.folderId))) throw new HttpError(it ? 403 : 400, 'Read access denied for item.');
          if (path[2] === 'files') return json(page([...this.files.values()].filter((f) => f.itemId === id)).map((f) => this.fileJson(f)));
          return json(this.itemJson(it));
        }
        if (!this.canRead(user, this.folders.get(params.folderId))) throw new HttpError(403, 'Read access denied for folder.');
        const its = [...this.items.values()].filter((i) => i.folderId === params.folderId && (!params.name || i.name === params.name));
        return json(page(its).map((i) => this.itemJson(i)));
      }
      case 'POST item': {
        const folder = this.folders.get(params.folderId);
        if (!this.canWrite(user, folder)) throw new HttpError(403, 'Write access denied for folder.');
        const existing = [...this.items.values()].find((i) => i.folderId === params.folderId && i.name === params.name);
        if (existing && params.reuseExisting === 'true') return json(this.itemJson(existing));
        const iid = this.addItem(params.folderId, params.name, { description: params.description, meta: params.metadata ? JSON.parse(params.metadata) : {} });
        return json(this.itemJson(this.items.get(iid)!));
      }
      case 'PUT item': {
        const it = this.items.get(id);
        if (!it || !this.canWrite(user, this.folders.get(it.folderId))) throw new HttpError(403, 'Write access denied for item.');
        if (path[2] === 'metadata') {
          const meta = JSON.parse(new TextDecoder().decode(raw ?? new Uint8Array()));
          for (const [k, v] of Object.entries(meta)) if (v === null) delete it.meta[k];
          else it.meta[k] = v;
          it.updated = this.now();
          return json(this.itemJson(it));
        }
        break;
      }
      case 'DELETE item': {
        const it = this.items.get(id);
        if (!it || !this.canWrite(user, this.folders.get(it.folderId))) throw new HttpError(403, 'Write access denied for item.');
        this.items.delete(id);
        for (const f of [...this.files.values()]) if (f.itemId === id) this.files.delete(f._id);
        return json({ message: `Deleted item ${it.name}.` });
      }
      case 'POST file': {
        if (id) break;
        const it = this.items.get(params.parentId);
        if (params.parentType !== 'item' || !it || !this.canWrite(user, this.folders.get(it.folderId))) throw new HttpError(403, 'Write access denied.');
        const bytes = raw ?? new Uint8Array();
        if (Number(params.size) !== bytes.byteLength) return json({ _id: this.id(), _modelType: 'upload', received: bytes.byteLength, size: Number(params.size) });
        const fid = this.addFile(it._id, params.name, bytes.slice(), params.mimeType);
        return json(this.fileJson(this.files.get(fid)!));
      }
      case 'GET file': {
        const f = this.files.get(id);
        const it = f && this.items.get(f.itemId);
        if (!f || !it || !this.canRead(user, this.folders.get(it.folderId))) throw new HttpError(f ? 403 : 400, 'Read access denied for file.');
        if (path[2] !== 'download') return json(this.fileJson(f));
        const range = Object.entries(headers).find(([k]) => k.toLowerCase() === 'range')?.[1];
        const m = range && /^bytes=(\d+)-(\d*)$/.exec(range);
        if (m) {
          const start = Number(m[1]);
          const end = Math.min(m[2] ? Number(m[2]) : f.bytes.byteLength - 1, f.bytes.byteLength - 1);
          return new Response(f.bytes.slice(start, end + 1), { status: 206, headers: { 'Content-Range': `bytes ${start}-${end}/${f.bytes.byteLength}`, 'Content-Type': f.mimeType } });
        }
        return new Response(f.bytes.slice(), { status: 200, headers: { 'Content-Type': f.mimeType, 'Content-Length': String(f.bytes.byteLength), 'Accept-Ranges': 'bytes' } });
      }
      case 'GET resource':
        if (id === 'search') return json(this.search(params, user, limit, offset));
        break;
    }
    return json({ message: `Not implemented in the fake: ${method} ${path.join('/')}` }, 501);
  }

  private search(params: Record<string, string>, user: Id | undefined, limit: number, offset: number) {
    const mode = params.mode ?? 'text';
    const types = JSON.parse(params.types ?? '[]') as string[];
    if ((params.parentType === undefined) !== (params.parentId === undefined)) throw new HttpError(400, 'parentType and parentId must be passed together.');
    const visible = [...this.items.values()].filter((i) => this.canRead(user, this.folders.get(i.folderId)) && (!params.parentType || this.within(i.folderId, params.parentType, params.parentId)));
    let items: Item[];
    if (mode === 'text' || mode === 'prefix') {
      const words = (params.q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      items = visible.filter((i) => {
        const hay = `${i.name} ${i.description}`.toLowerCase();
        return mode === 'prefix' ? i.name.toLowerCase().startsWith(words.join(' ')) : words.some((w) => hay.includes(w));
      });
    } else {
      const handler = this.modes.get(mode);
      if (!handler) throw new HttpError(400, `Search mode handler '${mode}' not found.`);
      items = handler(params.q ?? '', visible) as Item[];
    }
    const out: Record<string, unknown[]> = {};
    if (types.includes('item')) out.item = items.slice(offset, offset + limit).map((i) => this.itemJson(i));
    if (types.includes('folder')) out.folder = [];
    if (types.includes('collection')) out.collection = [];
    return out;
  }
}

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function bodyBytes(body: NonNullable<FetchInit['body']>): Promise<Uint8Array> {
  if (typeof body === 'string') return new TextEncoder().encode(body);
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  return new Uint8Array(await new Response(body).arrayBuffer());
}
