import { describe, expect, it } from 'vitest';
import type { Fetch } from '@data-exp-lab/core';
import { FakeGirder } from './index.ts';
import { GirderClient, GirderError, girderCatalog, girderDatasetBase, girderFolderFetch, geoMeta, readGeoMeta, readLonLatBox, mappingWith, fileType } from '../index.ts';

const API = 'https://girder.test/api/v1';

/** A server with one user and a shared collection: two located items (one west, one east), one not located. */
function setup() {
  const g = new FakeGirder({ apiRoot: API });
  const alice = g.addUser('alice');
  const bob = g.addUser('bob');
  const coll = g.addCollection('Survey', { readers: [alice.user._id], writers: [alice.user._id] });
  const maps = g.addFolder({ type: 'collection', id: coll }, 'Maps');
  const west = g.addItem(maps, 'west grid', {
    description: 'Synthetic surface, western block',
    meta: { geo: { bbox: [-91, 40, -90, 41] }, kind: 'surface' },
    files: [{ name: 'west.zmap', bytes: 'zmap text' }],
  });
  const east = g.addItem(maps, 'east image', {
    meta: { bbox: { west: -88, south: 40, east: -87, north: 41 } },
    files: [{ name: 'east.tif', bytes: new Uint8Array([1, 2, 3, 4, 5]), mimeType: 'image/tiff' }],
  });
  g.addItem(maps, 'notes', { files: [{ name: 'notes.txt', bytes: 'no location' }] });
  const client = new GirderClient({ apiRoot: API, fetch: g.fetch, token: alice.token });
  return { g, alice, bob, coll, maps, west, east, client };
}

describe('GirderClient', () => {
  it('reads who is logged in, and exchanges an API key for a token', async () => {
    const { g, alice } = setup();
    expect((await new GirderClient({ apiRoot: API, fetch: g.fetch, token: alice.token }).me())?.login).toBe('alice');
    expect(await new GirderClient({ apiRoot: API, fetch: g.fetch }).me()).toBeNull();
    const token = await new GirderClient({ apiRoot: API, fetch: g.fetch }).tokenFromApiKey(alice.apiKey);
    expect((await new GirderClient({ apiRoot: API, fetch: g.fetch, token }).me())?.login).toBe('alice');
    expect(g.log.at(-1)?.headers['Girder-Token'] ?? Object.values(g.log.at(-1)!.headers).join()).toContain(token);
  });

  it('refuses a non-http API root and ids that are not ids', async () => {
    const { client } = setup();
    expect(() => new GirderClient({ apiRoot: 'file:///etc', fetch: (() => {}) as unknown as Fetch })).toThrow(GirderError);
    await expect(client.getItem('../../user')).rejects.toThrow();
  });

  it('lists, creates, tags, uploads, downloads and deletes', async () => {
    const { client, alice, maps } = setup();
    const items = await client.listItems(maps);
    expect(items.map((i) => i.name).sort()).toEqual(['east image', 'notes', 'west grid']);
    const views = await client.createFolder('folder', alice.privateFolder, 'Views', { reuseExisting: true });
    expect((await client.createFolder('folder', alice.privateFolder, 'Views', { reuseExisting: true }))._id).toBe(views._id);
    const item = await client.createItem(views._id, 'my view', { metadata: { kind: 'view' } });
    await client.setItemMetadata(item._id, { note: 'kept', kind: null });
    expect((await client.getItem(item._id)).meta).toEqual({ note: 'kept' });
    const file = await client.uploadFile(item._id, 'view.json', '{"v":2}', 'application/json');
    expect(await client.readText(file._id)).toBe('{"v":2}');
    const ranged = await client.fetchFile(file._id, { headers: { Range: 'bytes=1-2' } });
    expect(ranged.status).toBe(206);
    expect(await ranged.text()).toBe('"v');
    await client.deleteItem(item._id);
    await expect(client.getItem(item._id)).rejects.toThrow(GirderError);
  });

  it('keeps users to what they may read and write', async () => {
    const { g, bob, maps, west } = setup();
    const asBob = new GirderClient({ apiRoot: API, fetch: g.fetch, token: bob.token });
    await expect(asBob.getItem(west)).rejects.toMatchObject({ status: 403 });
    await expect(asBob.createItem(maps, 'intruder')).rejects.toMatchObject({ status: 403 });
    expect((await asBob.collections()).length).toBe(0);
  });
});

describe('metadata', () => {
  it('reads the default convention, other common shapes, and custom paths', () => {
    expect(readGeoMeta({ geo: { bbox: [-91, 40, -90, 41] }, kind: 'surface' })).toMatchObject({ bbox: [-91, 40, -90, 41], kind: 'surface' });
    expect(readGeoMeta({ bbox: { xmin: 1, ymin: 2, xmax: 3, ymax: 4 } })?.bbox).toEqual([1, 2, 3, 4]);
    expect(readGeoMeta({ nothing: true })).toBeNull();
    expect(readLonLatBox([0, 50, 1, 40])).toBeNull();
    expect(readLonLatBox([-200, 0, 0, 1])).toBeNull();
    const mapping = mappingWith({ bbox: ['spatial.extent'] });
    expect(readGeoMeta({ spatial: { extent: [5, 6, 7, 8] } }, mapping)?.bbox).toEqual([5, 6, 7, 8]);
    const footprint = { type: 'Polygon' as const, coordinates: [[[0, 0], [2, 0], [2, 1], [0, 1], [0, 0]]] };
    expect(readGeoMeta(geoMeta(footprint, { crs: 'EPSG:4326' }))).toMatchObject({ bbox: [0, 0, 2, 1], crs: 'EPSG:4326' });
  });

  it('gives files a media type from the name when Girder has none', () => {
    expect(fileType({ name: 'a.tif', mimeType: 'application/octet-stream' })).toContain('geotiff');
    expect(fileType({ name: 'a.copc.laz', mimeType: '' })).toBe('application/vnd.laszip+copc');
    expect(fileType({ name: 'a.csv', mimeType: 'text/csv; header=present' })).toBe('text/csv; header=present');
  });
});

describe('girderCatalog', () => {
  const west = { bbox: [-91.5, 39.5, -89.5, 41.5] as [number, number, number, number] };

  it('falls back from a missing geo search mode to text search filtered by location', async () => {
    const { client, coll } = setup();
    const cat = girderCatalog({ id: 'g', label: 'Girder', client, root: { type: 'collection', id: coll } });
    const page = await cat.search({ text: 'grid', ...west });
    expect(cat.level()).toBe('local');
    expect(page.items.map((i) => i.properties.title)).toEqual(['west grid']);
    const asset = Object.values(page.items[0].assets)[0];
    expect(asset.href).toMatch(new RegExp(`^${API}/file/[0-9a-f]{24}/download/west\\.zmap$`));
  });

  it('walks the folders when there is no text, and skips items without a location', async () => {
    const { client, coll } = setup();
    const cat = girderCatalog({ id: 'g', label: 'Girder', client, root: { type: 'collection', id: coll }, geoMode: false });
    const all = await cat.search({ bbox: [-180, -90, 180, 90] });
    expect(all.items.map((i) => i.properties.title).sort()).toEqual(['east image', 'west grid']);
    expect((await cat.search(west)).items.map((i) => i.properties.title)).toEqual(['west grid']);
    expect((await cat.collections()).map((c) => c.title)).toEqual(['Maps']);
  });

  it('uses a server geo search mode when there is one, and pages through it', async () => {
    const { g, client, coll } = setup();
    const asked: string[] = [];
    g.modes.set('zmapviewer_geo', (q, items) => {
      asked.push(q);
      return items.filter((i) => Object.keys(i.meta).length > 0);
    });
    const cat = girderCatalog({ id: 'g', label: 'Girder', client, root: { type: 'collection', id: coll } });
    const first = await cat.search({ ...west, limit: 1 });
    expect(cat.level()).toBe('geo');
    expect(JSON.parse(asked[0])).toMatchObject({ bbox: west.bbox });
    expect(first.items).toHaveLength(1);
    const second = await cat.next(first.next);
    expect(second.items).toHaveLength(1);
    expect(second.items[0].id).not.toBe(first.items[0].id);
  });
});

describe('girderFolderFetch', () => {
  it('finds a dataset path in the folder tree, with ranges, and passes other URLs on', async () => {
    const { g, client, alice } = setup();
    const ds = g.addFolder({ type: 'folder', id: alice.privateFolder }, 'dataset');
    g.addItem(ds, 'layout.json', { files: [{ name: 'layout.json', bytes: '{"surfaces":[]}' }] });
    const grids = g.addFolder({ type: 'folder', id: ds }, 'grids');
    g.addItem(grids, 'top.zmap', { files: [{ name: 'top.zmap', bytes: '0123456789' }] });
    const other: string[] = [];
    const fetch = girderFolderFetch(client, async (url) => {
      other.push(url);
      return new Response('elsewhere');
    });
    const base = girderDatasetBase(ds);
    expect(await (await fetch(`${base}layout.json`)).text()).toBe('{"surfaces":[]}');
    const part = await fetch(`${base}grids/top.zmap`, { headers: { Range: 'bytes=2-4' } });
    expect(await part.text()).toBe('234');
    expect((await fetch(`${base}grids/missing.zmap`)).status).toBe(404);
    expect((await fetch(`${base}../secret`)).status).toBe(400);
    expect(await (await fetch('https://example.test/x')).text()).toBe('elsewhere');
    expect(other).toEqual(['https://example.test/x']);
    expect(() => girderDatasetBase('not-an-id')).toThrow();
  });
});
