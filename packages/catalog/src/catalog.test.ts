import { describe, expect, it } from 'vitest';
import type { FetchInit } from '@data-exp-lab/core';
import type { Polygon } from 'geojson';
import { assetUrl, footprintBox, itemKinds, loadableAssets, readItem } from './items.ts';
import { boxRegion, MAX_REGION_VERTICES, regionBox, selectionRegion, viewRegion } from './region.ts';
import { intersects } from './spatial.ts';
import { searchBody, stacApi, staticCatalog } from './stac.ts';
import type { Footprint, Region } from './types.ts';

/** Scene units are thousandths of a degree. */
const transform = {
  sceneToLonLatBatch(xs: Float64Array, ys: Float64Array) {
    for (let k = 0; k < xs.length; k++) [xs[k], ys[k]] = [xs[k] / 1000, ys[k] / 1000];
  },
};

const square = (x0: number, y0: number, size: number): Polygon => ({
  type: 'Polygon',
  coordinates: [[[x0, y0], [x0 + size, y0], [x0 + size, y0 + size], [x0, y0 + size], [x0, y0]]],
});

function item(id: string, geometry: Footprint, assets: Record<string, unknown>, properties: Record<string, unknown> = {}, collection?: string) {
  return { type: 'Feature', stac_version: '1.0.0', id, geometry, properties, assets, links: [], ...(collection ? { collection } : {}) };
}

const COG = 'image/tiff; application=geotiff; profile=cloud-optimized';
const ITEMS = [
  item('ortho', square(-88.5, 39.0, 0.2), { data: { href: 'ortho.tif', type: COG, roles: ['data'] }, thumb: { href: 't.png', roles: ['thumbnail'] } }, { datetime: '2024-05-01T00:00:00Z' }, 'imagery'),
  item('tops', square(-88.2, 39.2, 0.3), { grid: { href: 'grids/top.zmap', roles: ['data'] } }, { datetime: '2019-01-01T00:00:00Z' }, 'surfaces'),
  item('wells', { type: 'Point', coordinates: [-87.5, 39.5] }, { collars: { href: 'c.csv', type: 'text/csv' }, logs: { href: 'g.csv', type: 'text/csv' } }, { datetime: '2020-06-01T00:00:00Z' }, 'holes'),
];

describe('catalog items', () => {
  it('reads STAC items and says what they can be shown as', () => {
    const ortho = readItem(ITEMS[0], 'https://cat.example/items/ortho.json');
    expect(ortho.bbox).toEqual([-88.5, 39.0, -88.3, 39.2]);
    expect(itemKinds(ortho)).toEqual(['image']);
    expect(loadableAssets(ortho).map((a) => a.key)).toEqual(['data']);
    expect(assetUrl(ortho, ortho.assets.data)).toBe('https://cat.example/items/ortho.tif');
    expect(itemKinds(readItem(ITEMS[1]))).toEqual(['surface']);
    expect(loadableAssets(readItem(ITEMS[2])).map((a) => [a.key, a.kind])).toEqual([['collars', 'hole'], ['logs', 'hole']]);
    expect(itemKinds(readItem({ ...ITEMS[1], properties: { 'zmapviewer:kind': 'hole' } }))).toEqual(['hole']);
  });

  it.each([
    [{ ...ITEMS[0], type: 'FeatureCollection' }, /Feature/],
    [{ ...ITEMS[0], id: 7 }, /id/],
    [{ ...ITEMS[0], geometry: square(-200, 0, 1) }, /degrees/],
    [{ ...ITEMS[0], geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] } }, /unsupported/],
    [{ ...ITEMS[0], assets: { a: { type: COG } } }, /href/],
    [{ ...ITEMS[0], geometry: { type: 'Polygon', coordinates: [Array.from({ length: 20_001 }, (_, k) => [k / 1e5, 0])] } }, /vertices/],
  ])('refuses malformed items', (raw, message) => {
    expect(() => readItem(raw)).toThrow(message);
  });
});

describe('intersects', () => {
  const region = square(0, 0, 1);
  const box = regionBox(region);
  const hit = (g: Footprint) => intersects(g, footprintBox(g), region, box);
  it('finds overlap, containment either way, touching, and misses', () => {
    expect(hit(square(0.5, 0.5, 1))).toBe(true);
    expect(hit(square(0.2, 0.2, 0.1))).toBe(true);
    expect(hit(square(-1, -1, 3))).toBe(true);
    expect(hit(square(1, 0, 1))).toBe(true);
    expect(hit(square(2, 2, 1))).toBe(false);
    expect(hit({ type: 'Point', coordinates: [0.5, 0.5] })).toBe(true);
    expect(hit({ type: 'Point', coordinates: [1.5, 0.5] })).toBe(false);
  });
  it('misses a footprint inside the bounding box of an L-shaped region but outside its arms', () => {
    const l: Region = { type: 'Polygon', coordinates: [[[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2], [0, 0]]] };
    expect(intersects(square(1.4, 1.4, 0.2), [1.4, 1.4, 1.6, 1.6], l, regionBox(l))).toBe(false);
    expect(intersects(square(0.4, 1.4, 0.2), [0.4, 1.4, 0.6, 1.6], l, regionBox(l))).toBe(true);
  });
});

describe('regions', () => {
  it('turns selections, the view and extents into lon/lat regions', () => {
    expect(selectionRegion({ kind: 'point', x: -88000, y: 39000 }, transform)).toEqual({ type: 'Point', coordinates: [-88, 39] });
    const box = boxRegion([-88500, -88000, 39000, 39500], transform);
    expect(regionBox(box)).toEqual([-88.5, 39, -88, 39.5]);
    expect(box.coordinates[0].length).toBe(4 * 16 + 1);
    expect(viewRegion([], transform)).toBeNull();
    const dense: [number, number][] = Array.from({ length: 50_000 }, (_, k) => [Math.cos(k / 8000) * 1000, Math.sin(k / 8000) * 1000]);
    const drawn = selectionRegion({ kind: 'polygon', ring: dense }, transform) as Polygon;
    expect(drawn.coordinates[0].length).toBeLessThanOrEqual(MAX_REGION_VERTICES + 1);
  });
});

function fakeFetch(routes: Record<string, (init?: { method?: string; body?: string }) => unknown>) {
  const calls: { url: string; method: string; body?: unknown }[] = [];
  const fetchFn = async (url: string, raw?: FetchInit) => {
    const init = { method: raw?.method, body: typeof raw?.body === 'string' ? raw.body : undefined };
    calls.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : undefined });
    const route = routes[url];
    if (!route) return new Response('missing', { status: 404 });
    return new Response(JSON.stringify(route(init)), { headers: { 'Content-Type': 'application/json' } });
  };
  return { fetchFn, calls };
}

describe('static catalogs', () => {
  const { fetchFn, calls } = fakeFetch({ 'https://cat.example/items.json': () => ({ type: 'FeatureCollection', features: [...ITEMS, { type: 'Feature', id: 'broken' }] }) });
  const cat = staticCatalog({ id: 's', label: 'S', url: 'https://cat.example/items.json', fetch: fetchFn });

  it('searches by region, collection, time and kind, loading the file once', async () => {
    const ids = async (q: Parameters<typeof cat.search>[0]) => (await cat.search(q)).items.map((i) => i.id);
    expect(await ids({})).toEqual(['ortho', 'tops', 'wells']);
    expect(await ids({ intersects: square(-88.35, 39.1, 0.2) })).toEqual(['ortho', 'tops']);
    expect(await ids({ intersects: { type: 'Point', coordinates: [-87.5, 39.5] } })).toEqual(['wells']);
    expect(await ids({ collections: ['holes', 'surfaces'] })).toEqual(['tops', 'wells']);
    expect(await ids({ datetime: '2020-01-01T00:00:00Z/..' })).toEqual(['ortho', 'wells']);
    expect(await ids({ kinds: ['image', 'hole'] })).toEqual(['ortho', 'wells']);
    expect(calls).toHaveLength(1);
    expect((await cat.collections()).map((c) => c.id)).toEqual(['imagery', 'surfaces', 'holes']);
  });

  it('pages through results', async () => {
    const first = await cat.search({ limit: 2 });
    expect(first.items.map((i) => i.id)).toEqual(['ortho', 'tops']);
    const second = await cat.next(first.next);
    expect(second.items.map((i) => i.id)).toEqual(['wells']);
    expect(second.next).toBeUndefined();
  });
});

describe('STAC APIs', () => {
  it('posts the search and follows next links on the same server only', async () => {
    const { fetchFn, calls } = fakeFetch({
      'https://stac.example/api/search': (init) =>
        JSON.parse(init!.body!).token
          ? { type: 'FeatureCollection', features: [ITEMS[2]], links: [{ rel: 'next', href: 'https://elsewhere.example/search' }] }
          : { type: 'FeatureCollection', features: ITEMS.slice(0, 2), numberMatched: 3, links: [{ rel: 'next', href: 'search', method: 'POST', body: { token: 'p2' } }] },
      'https://stac.example/api/collections': () => ({ collections: [{ id: 'imagery', title: 'Imagery', extent: { spatial: { bbox: [[-91, 37, -87, 42]] } } }, { nope: 1 }] }),
    });
    const api = stacApi({ id: 'a', label: 'A', root: 'https://stac.example/api', fetch: fetchFn });
    const region = square(-88.4, 39.1, 0.5);
    const first = await api.search({ intersects: region, collections: ['imagery', 'surfaces'], limit: 5000 });
    expect(calls[0]).toEqual({ url: 'https://stac.example/api/search', method: 'POST', body: { limit: 1000, intersects: region, collections: ['imagery', 'surfaces'] } });
    expect(first.items.map((i) => i.id)).toEqual(['ortho', 'tops']);
    expect(first.matched).toBe(3);
    const second = await api.next(first.next);
    expect(calls[1].body).toEqual({ token: 'p2' });
    expect(second.items.map((i) => i.id)).toEqual(['wells']);
    expect(second.next).toBeUndefined();
    expect(await api.collections()).toEqual([{ id: 'imagery', title: 'Imagery', bbox: [-91, 37, -87, 42] }]);
  });

  it('builds a bbox search when there is no region', () => {
    expect(searchBody({ bbox: [-89, 38, -88, 39], datetime: '2020-01-01T00:00:00Z/..' })).toEqual({ limit: 100, bbox: [-89, 38, -88, 39], datetime: '2020-01-01T00:00:00Z/..' });
  });

  it('reports HTTP errors', async () => {
    const { fetchFn } = fakeFetch({});
    await expect(stacApi({ id: 'a', label: 'A', root: 'https://stac.example/', fetch: fetchFn }).search({})).rejects.toThrow(/404/);
  });
});
