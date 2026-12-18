/**
 * Catalogs that speak STAC: a STAC API (searched by the server, `POST /search`), or static STAC
 * JSON (a FeatureCollection of items, filtered here). Fetching is injected, so tests and other
 * hosts (a dropped folder, a Girder plugin with its own token handling) supply it.
 */
import type { Fetch } from '@data-exp-lab/core';
import { itemKinds, readItem } from './items.ts';
import { regionBox } from './region.ts';
import { intersects, boxesMeet } from './spatial.ts';
import { MAX_PAGE_ITEMS, type Catalog, type CatalogCollection, type CatalogItem, type CatalogPage, type CatalogQuery } from './types.ts';

/** Largest catalog response read, in bytes. */
export const MAX_RESPONSE_BYTES = 20 * 1024 * 1024;
const DEFAULT_LIMIT = 100;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

type Init = NonNullable<Parameters<Fetch>[1]>;

async function readJson(fetchFn: Fetch, url: string, init: Init = {}, signal?: AbortSignal): Promise<unknown> {
  const res = await fetchFn(url, { ...init, signal });
  if (!res.ok) throw new Error(`catalog: ${url}: HTTP ${res.status}`);
  const size = Number(res.headers.get('Content-Length'));
  if (size > MAX_RESPONSE_BYTES) throw new Error(`catalog: ${url}: response over ${MAX_RESPONSE_BYTES} bytes`);
  const text = await res.text();
  if (text.length > MAX_RESPONSE_BYTES) throw new Error(`catalog: ${url}: response over ${MAX_RESPONSE_BYTES} bytes`);
  return JSON.parse(text);
}

/** Items of a FeatureCollection; items that fail their checks are skipped and counted. */
function readItems(raw: unknown, self: string): { items: CatalogItem[]; skipped: number } {
  if (!isObject(raw) || !Array.isArray(raw.features)) throw new Error('catalog: not a FeatureCollection');
  const items: CatalogItem[] = [];
  let skipped = 0;
  for (const f of raw.features.slice(0, MAX_PAGE_ITEMS)) {
    try {
      items.push(readItem(f, self));
    } catch {
      skipped++;
    }
  }
  return { items, skipped };
}

function matchesKinds(item: CatalogItem, q: CatalogQuery): boolean {
  return !q.kinds?.length || itemKinds(item).some((k) => q.kinds!.includes(k));
}

function inInterval(item: CatalogItem, datetime: string | undefined): boolean {
  if (!datetime) return true;
  const [from, to = from] = datetime.split('/');
  const t = Date.parse(String(item.properties.datetime ?? item.properties.start_datetime ?? ''));
  if (Number.isNaN(t)) return false;
  return (from === '..' || t >= Date.parse(from)) && (to === '..' || t <= Date.parse(to));
}

function matchesText(item: CatalogItem, text: string | undefined): boolean {
  const words = text?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
  if (!words.length) return true;
  const hay = [item.id, item.properties.title, item.properties.description].filter((v) => typeof v === 'string').join(' ').toLowerCase();
  return words.every((w) => hay.includes(w));
}

/**
 * Whether an item answers a query: its region, collection, time, kinds and text. Static catalogs
 * and catalogs filtered in the browser use it.
 */
export function matchesQuery(i: CatalogItem, q: CatalogQuery): boolean {
  const rbox = q.intersects ? regionBox(q.intersects) : q.bbox;
  return (
    (!q.collections?.length || (i.collection !== undefined && q.collections.includes(i.collection))) &&
    (!rbox || boxesMeet(i.bbox, rbox)) &&
    (!q.intersects || intersects(i.geometry, i.bbox, q.intersects, rbox!)) &&
    inInterval(i, q.datetime) &&
    matchesKinds(i, q) &&
    matchesText(i, q.text)
  );
}

/** The STAC API search body for a query (STAC API – Item Search, POST). */
export function searchBody(q: CatalogQuery): Record<string, unknown> {
  const body: Record<string, unknown> = { limit: Math.min(q.limit ?? DEFAULT_LIMIT, MAX_PAGE_ITEMS) };
  if (q.intersects) body.intersects = q.intersects;
  else if (q.bbox) body.bbox = q.bbox;
  if (q.collections?.length) body.collections = q.collections;
  if (q.datetime) body.datetime = q.datetime;
  // The free-text extension's parameter; servers without it ignore it.
  if (q.text?.trim()) body.q = q.text.trim();
  return body;
}

/** A STAC API at `root` (its landing page URL). Kinds are filtered here; the rest by the server. */
export function stacApi(opts: { id: string; label: string; root: string; fetch: Fetch }): Catalog {
  const root = opts.root.endsWith('/') ? opts.root : `${opts.root}/`;
  type Next = { href: string; method: string; body?: unknown; kinds?: CatalogQuery['kinds'] };

  async function page(url: string, init: Init, kinds: CatalogQuery['kinds'], signal?: AbortSignal): Promise<CatalogPage> {
    const raw = await readJson(opts.fetch, url, init, signal);
    const { items } = readItems(raw, url);
    const result: CatalogPage = { items: items.filter((i) => matchesKinds(i, { kinds })) };
    const r = raw as Record<string, unknown>;
    const ctx = isObject(r.context) ? r.context.matched : r.numberMatched;
    if (typeof ctx === 'number') result.matched = ctx;
    const next = Array.isArray(r.links) ? r.links.find((l) => isObject(l) && l.rel === 'next' && typeof l.href === 'string') : undefined;
    if (isObject(next)) {
      const href = new URL(next.href as string, url).href;
      // A next link may only lead back to the same server.
      if (new URL(href).origin === new URL(root).origin) {
        result.next = { href, method: next.method === 'POST' ? 'POST' : 'GET', body: next.body, kinds } satisfies Next;
      }
    }
    return result;
  }

  const post = (body: unknown): Init => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  return {
    id: opts.id,
    label: opts.label,
    async collections(signal) {
      const raw = await readJson(opts.fetch, new URL('collections', root).href, {}, signal);
      const list = isObject(raw) && Array.isArray(raw.collections) ? raw.collections : [];
      return list.filter(isObject).filter((c) => typeof c.id === 'string').slice(0, MAX_PAGE_ITEMS).map((c): CatalogCollection => {
        const out: CatalogCollection = { id: c.id as string, title: typeof c.title === 'string' ? c.title : (c.id as string) };
        if (typeof c.description === 'string') out.description = c.description.slice(0, 2000);
        const box = isObject(c.extent) && isObject(c.extent.spatial) && Array.isArray(c.extent.spatial.bbox) ? c.extent.spatial.bbox[0] : null;
        if (Array.isArray(box) && box.length === 4 && box.every((v) => typeof v === 'number' && Number.isFinite(v))) out.bbox = box as CatalogCollection['bbox'];
        return out;
      });
    },
    search(q, signal) {
      return page(new URL('search', root).href, post(searchBody(q)), q.kinds, signal);
    },
    next(token, signal) {
      const t = token as Next;
      if (!isObject(t) || typeof t.href !== 'string') throw new Error('catalog: not a page token');
      const init = t.method === 'POST' ? post(t.body ?? {}) : {};
      return page(t.href, init, t.kinds, signal);
    },
  };
}

/**
 * Static STAC: one FeatureCollection of items at `url` (as a STAC API's search would return, or
 * `stac-geoparquet` turned to JSON), searched here. Suits a catalog written next to a dataset.
 */
export function staticCatalog(opts: { id: string; label: string; url: string; fetch: Fetch }): Catalog {
  let all: Promise<CatalogItem[]> | null = null;
  const load = (signal?: AbortSignal) => {
    all ??= readJson(opts.fetch, opts.url, {}, signal).then((raw) => readItems(raw, opts.url).items);
    all.catch(() => (all = null));
    return all;
  };
  const hits = async (q: CatalogQuery, signal?: AbortSignal): Promise<CatalogItem[]> => {
    const items = await load(signal);
    return items.filter((i) => matchesQuery(i, q));
  };
  const pageOf = (items: CatalogItem[], start: number, limit: number, query: CatalogQuery): CatalogPage => {
    const slice = items.slice(start, start + limit);
    const page: CatalogPage = { items: slice, matched: items.length };
    if (start + limit < items.length) page.next = { start: start + limit, limit, query };
    return page;
  };
  return {
    id: opts.id,
    label: opts.label,
    async collections(signal) {
      const ids = [...new Set((await load(signal)).map((i) => i.collection).filter((c): c is string => !!c))];
      return ids.map((id) => ({ id, title: id }));
    },
    async search(q, signal) {
      return pageOf(await hits(q, signal), 0, Math.min(q.limit ?? DEFAULT_LIMIT, MAX_PAGE_ITEMS), q);
    },
    async next(token, signal) {
      const t = token as { start: number; limit: number; query: CatalogQuery };
      if (!isObject(t) || !Number.isInteger(t.start)) throw new Error('catalog: not a page token');
      return pageOf(await hits(t.query, signal), t.start, t.limit, t.query);
    },
  };
}

