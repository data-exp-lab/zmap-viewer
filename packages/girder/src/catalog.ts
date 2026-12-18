/**
 * A Girder server as a `Catalog`. Girder's own search does not look at metadata or location, so
 * the search runs at the best level the server offers:
 * 1. a server-side geo search mode (the viewer's Girder plugin, `zmapviewer_geo`);
 * 2. text search over item names and descriptions, filtered here by location;
 * 3. with no text, a bounded walk of the catalog's folders, filtered here.
 * See docs/girder.md.
 */
import { MAX_PAGE_ITEMS, matchesQuery, type Catalog, type CatalogAsset, type CatalogItem, type CatalogPage, type CatalogQuery } from '@data-exp-lab/catalog';
import { isUnknownSearchMode, type GirderClient, type GirderFile, type GirderItem, type ParentType } from './client.ts';
import { mappingWith, readGeoMeta, type MetaMapping } from './meta.ts';

export const GEO_SEARCH_MODE = 'zmapviewer_geo';
/** Most items looked at for one search filtered here (levels 2 and 3). */
export const DEFAULT_SCAN = 1000;
const DEFAULT_LIMIT = 50;
/** Most folders entered in a walk, and how deep. */
const MAX_WALK_FOLDERS = 200;
const MAX_WALK_DEPTH = 4;
/** Item file listings fetched at once. */
const FILE_CONCURRENCY = 6;

export interface GirderCatalogOptions {
  id: string;
  label: string;
  client: GirderClient;
  /** Where the catalog's items are; the whole server (what the user can read) when absent. */
  root?: { type: 'collection' | 'folder'; id: string };
  /** Where location metadata is; see meta.ts. */
  mapping?: Partial<MetaMapping>;
  /** The server's geo search mode, or false to never try one. */
  geoMode?: string | false;
  /** Most items looked at when filtering here. */
  scan?: number;
}

type Token = { level: 'geo'; q: string; offset: number; limit: number; parent?: Parent; query: CatalogQuery } | { level: 'local'; matches: GirderItem[]; offset: number; limit: number; query: CatalogQuery };
type Parent = { parentType: ParentType; parentId: string };

const MIME: [RegExp, string][] = [
  [/\.tiff?$/i, 'image/tiff; application=geotiff'],
  [/\.geojson$/i, 'application/geo+json'],
  [/\.csv$/i, 'text/csv'],
  [/\.copc\.laz$/i, 'application/vnd.laszip+copc'],
  [/\.laz$/i, 'application/vnd.laszip'],
  [/\.las$/i, 'application/vnd.las'],
  [/\.(zmap|grd|dat)$/i, 'text/plain; profile=zmap'],
  [/\.parquet$/i, 'application/vnd.apache.parquet'],
  [/\.json$/i, 'application/json'],
  [/\.png$/i, 'image/png'],
];

/** A media type for a file: Girder's when it is specific, otherwise from the name. */
export function fileType(file: Pick<GirderFile, 'name' | 'mimeType'>): string | undefined {
  if (file.mimeType && file.mimeType !== 'application/octet-stream' && !(file.mimeType === 'image/tiff' && /\.tiff?$/i.test(file.name))) return file.mimeType;
  return MIME.find(([re]) => re.test(file.name))?.[1] ?? file.mimeType;
}

/** A Girder item and its files as a catalog item, or null when it has no location. */
export function toCatalogItem(client: GirderClient, item: GirderItem, files: readonly GirderFile[], mapping: MetaMapping): CatalogItem | null {
  const geo = readGeoMeta(item.meta, mapping);
  if (!geo) return null;
  const assets: Record<string, CatalogAsset> = {};
  for (const f of files) {
    let key = f.name || f._id;
    for (let n = 2; key in assets; n++) key = `${f.name} (${n})`;
    const type = fileType(f);
    // The name in the path lets readers that go by extension recognise the file.
    assets[key] = {
      href: client.url(`file/${f._id}/download/${encodeURIComponent(f.name || 'file')}`),
      ...(type ? { type } : {}),
      title: f.name,
      roles: /^thumbnail\./i.test(f.name) ? ['thumbnail'] : ['data'],
    };
  }
  const properties: Record<string, unknown> = { title: item.name, 'girder:folderId': item.folderId, meta: item.meta };
  if (item.description) properties.description = item.description;
  if (geo.datetime) properties.datetime = geo.datetime;
  if (geo.kind) properties['zmapviewer:kind'] = geo.kind;
  if (geo.crs) properties['proj:wkt2'] = geo.crs;
  if (item.updated) properties.updated = item.updated;
  return { id: item._id, collection: item.folderId, geometry: geo.footprint, bbox: geo.bbox, properties, assets, self: client.url(`item/${item._id}`) };
}

async function mapLimited<T, R>(xs: readonly T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(xs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, xs.length) }, async () => {
      while (next < xs.length) {
        const k = next++;
        out[k] = await f(xs[k]);
      }
    }),
  );
  return out;
}

export function girderCatalog(opts: GirderCatalogOptions): Catalog & { readonly level: () => 'geo' | 'local' | 'unknown' } {
  const { client } = opts;
  const mapping = mappingWith(opts.mapping);
  const scan = Math.max(1, opts.scan ?? DEFAULT_SCAN);
  let geoMode: string | false = opts.geoMode ?? GEO_SEARCH_MODE;
  let level: 'geo' | 'local' | 'unknown' = geoMode ? 'unknown' : 'local';

  const parentOf = (q: CatalogQuery): Parent | undefined => {
    const c = q.collections?.[0];
    if (c) return { parentType: 'folder', parentId: c };
    return opts.root ? { parentType: opts.root.type, parentId: opts.root.id } : undefined;
  };

  const withFiles = async (items: readonly GirderItem[], signalQuery: CatalogQuery): Promise<CatalogItem[]> => {
    const out = await mapLimited(items, FILE_CONCURRENCY, async (i) => toCatalogItem(client, i, await client.listFiles(i._id), mapping));
    return out.filter((i): i is CatalogItem => i !== null && matchesQuery(i, { ...signalQuery, collections: undefined }));
  };

  /** Items whose metadata places them in the query's region, before their files are known. */
  const locatedMatch = (i: GirderItem, q: CatalogQuery): boolean => {
    const geo = readGeoMeta(i.meta, mapping);
    if (!geo) return false;
    const stub: CatalogItem = { id: i._id, geometry: geo.footprint, bbox: geo.bbox, properties: { title: i.name, description: i.description, ...(geo.datetime ? { datetime: geo.datetime } : {}) }, assets: {} };
    return matchesQuery(stub, { ...q, kinds: undefined, collections: undefined });
  };

  async function walk(parent: Parent | undefined, q: CatalogQuery): Promise<GirderItem[]> {
    const found: GirderItem[] = [];
    const queue: { parent: Parent; depth: number }[] = [];
    if (parent?.parentType === 'folder') queue.push({ parent, depth: 0 });
    else {
      const roots = parent ? [{ parentType: parent.parentType, parentId: parent.parentId }] : (await client.collections({ limit: 100 })).map((c) => ({ parentType: 'collection' as const, parentId: c._id }));
      for (const r of roots) for (const f of await client.listFolders(r.parentType, r.parentId, { limit: 100 })) queue.push({ parent: { parentType: 'folder', parentId: f._id }, depth: 1 });
    }
    let entered = 0;
    let looked = 0;
    while (queue.length && entered < MAX_WALK_FOLDERS && looked < scan) {
      const { parent: p, depth } = queue.shift()!;
      entered++;
      for (let offset = 0; looked < scan; offset += 200) {
        const items = await client.listItems(p.parentId, { limit: 200, offset });
        looked += items.length;
        found.push(...items.filter((i) => locatedMatch(i, q)));
        if (items.length < 200) break;
      }
      if (depth < MAX_WALK_DEPTH) for (const f of await client.listFolders('folder', p.parentId, { limit: 100 })) queue.push({ parent: { parentType: 'folder', parentId: f._id }, depth: depth + 1 });
    }
    return found;
  }

  async function textMatches(parent: Parent | undefined, q: CatalogQuery): Promise<GirderItem[]> {
    const found: GirderItem[] = [];
    for (let offset = 0; offset < scan; offset += 100) {
      const r = await client.search(q.text!.trim(), { mode: 'text', types: ['item'], limit: 100, offset, ...parent });
      found.push(...r.item.filter((i) => locatedMatch(i, { ...q, text: undefined })));
      if (r.item.length < 100) break;
    }
    return found;
  }

  async function localPage(t: Extract<Token, { level: 'local' }>): Promise<CatalogPage> {
    // Kinds need the files, so pages are filled from the located matches until full or exhausted.
    const items: CatalogItem[] = [];
    let offset = t.offset;
    while (items.length < t.limit && offset < t.matches.length) {
      const batch = t.matches.slice(offset, offset + (t.limit - items.length));
      offset += batch.length;
      items.push(...(await withFiles(batch, t.query)));
    }
    const page: CatalogPage = { items };
    if (offset < t.matches.length) page.next = { ...t, offset } satisfies Token;
    if (!t.query.kinds?.length) page.matched = t.matches.length;
    return page;
  }

  async function geoPage(t: Extract<Token, { level: 'geo' }>): Promise<CatalogPage> {
    const r = await client.search(t.q, { mode: geoMode as string, types: ['item'], limit: t.limit, offset: t.offset, ...t.parent });
    const items = await withFiles(r.item, { ...t.query, intersects: undefined, bbox: undefined, text: undefined, datetime: undefined });
    const page: CatalogPage = { items };
    if (r.item.length === t.limit) page.next = { ...t, offset: t.offset + t.limit } satisfies Token;
    return page;
  }

  const cat = {
    id: opts.id,
    label: opts.label,
    level: () => level,
    async collections() {
      const r = opts.root;
      if (r) return (await client.listFolders(r.type, r.id, { limit: 200 })).map((f) => ({ id: f._id, title: f.name, ...(f.description ? { description: f.description } : {}) }));
      return (await client.collections({ limit: 200 })).map((c) => ({ id: c._id, title: c.name, ...(c.description ? { description: c.description } : {}) }));
    },
    async search(q: CatalogQuery): Promise<CatalogPage> {
      const limit = Math.min(q.limit ?? DEFAULT_LIMIT, MAX_PAGE_ITEMS);
      const parent = parentOf(q);
      if (geoMode) {
        const body = { intersects: q.intersects, bbox: q.intersects ? undefined : q.bbox, text: q.text?.trim() || undefined, kinds: q.kinds, datetime: q.datetime };
        try {
          const page = await geoPage({ level: 'geo', q: JSON.stringify(body), offset: 0, limit, parent, query: q });
          level = 'geo';
          return page;
        } catch (e) {
          if (!isUnknownSearchMode(e)) throw e;
          geoMode = false;
          level = 'local';
        }
      }
      const matches = q.text?.trim() ? await textMatches(parent, q) : await walk(parent, q);
      return localPage({ level: 'local', matches, offset: 0, limit, query: q });
    },
    async next(token: unknown): Promise<CatalogPage> {
      const t = token as Token;
      if (typeof t !== 'object' || t === null || (t.level !== 'geo' && t.level !== 'local')) throw new Error('catalog: not a page token');
      return t.level === 'geo' ? geoPage(t) : localPage(t);
    },
  };
  return cat;
}
