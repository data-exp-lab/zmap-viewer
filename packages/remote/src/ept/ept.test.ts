import { describe, expect, it, vi } from 'vitest';
import type { RemoteFetch } from '../types.ts';
import {
  EptCache,
  EptHierarchy,
  nodeBounds,
  nodeSpacing,
  parseEptMetadata,
  ROOT_KEY,
  type Bounds3,
} from './ept.ts';

const BASE = 'https://example.invalid/IL_Made_Up_2021/';
const CUBE: Bounds3 = [1000, 2000, -512, 2024, 3024, 512];

const eptJson = {
  bounds: CUBE,
  boundsConforming: [1010, 2010, 100, 2000, 3000, 200],
  span: 128,
  points: 5000,
  dataType: 'laszip',
  hierarchyType: 'json',
  srs: { authority: 'EPSG', horizontal: '3857' },
  schema: [
    { name: 'X', type: 'signed', size: 4, scale: 0.01, offset: 1512 },
    { name: 'Y', type: 'signed', size: 4, scale: 0.01, offset: 2512 },
    { name: 'Z', type: 'signed', size: 4, scale: 0.001 },
    { name: 'Intensity', type: 'unsigned', size: 2 },
  ],
};

const files: Record<string, unknown> = {
  'ept.json': eptJson,
  'ept-hierarchy/0-0-0-0.json': { '0-0-0-0': 100, '1-0-0-0': 50, '1-1-1-1': 40, '2-0-0-0': -1, '2-1-0-0': 7 },
  'ept-hierarchy/2-0-0-0.json': { '2-0-0-0': 30, '3-0-0-0': 20, '3-1-1-1': -1 },
  'ept-hierarchy/3-1-1-1.json': { '3-1-1-1': 10, '4-2-2-2': 5 },
};

function fakeFetch() {
  return vi.fn<RemoteFetch>(async (url) => {
    const body = files[url.slice(BASE.length)];
    return body ? Response.json(body) : new Response('missing', { status: 404 });
  });
}

/** Requests stay pending until `release`, and reject when their signal aborts. */
function heldFetch() {
  const inner = fakeFetch();
  const waiting: (() => void)[] = [];
  const fetchFn = vi.fn<RemoteFetch>(
    (url, init) =>
      new Promise((resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        waiting.push(() => resolve(inner(url, init)));
      }),
  );
  return { fetchFn, release: () => waiting.splice(0).forEach((resolve) => resolve()) };
}

const signal = new AbortController().signal;
const urls = (fetchFn: ReturnType<typeof fakeFetch>) => fetchFn.mock.calls.map(([url]) => url.slice(BASE.length));

describe('parseEptMetadata', () => {
  it('reads the cube and the X/Y/Z scale and offset', () => {
    expect(parseEptMetadata(eptJson)).toEqual({
      cube: CUBE,
      boundsConforming: eptJson.boundsConforming,
      span: 128,
      points: 5000,
      scale: [0.01, 0.01, 0.001],
      offset: [1512, 2512, 0],
      pointBytes: 14,
    });
  });

  it('leaves out the point size when a dimension has none', () => {
    const schema = eptJson.schema.map(({ name, scale, offset }) => ({ name, scale, offset }));
    expect(parseEptMetadata({ ...eptJson, schema }).pointBytes).toBeUndefined();
  });

  it.each([
    [{ dataType: 'binary' }, 'dataType'],
    [{ hierarchyType: 'gzip' }, 'hierarchyType'],
    [{ srs: { horizontal: '26916' } }, 'srs.horizontal'],
    [{ srs: undefined }, 'srs.horizontal'],
    [{ bounds: [0, 0, 0] }, 'bounds'],
    [{ schema: eptJson.schema.slice(0, 2) }, 'Z dimension'],
  ])('rejects %o', (change, message) => {
    expect(() => parseEptMetadata({ ...eptJson, ...change })).toThrow(message);
  });
});

describe('node geometry', () => {
  it('halves the cube at each depth', () => {
    expect(nodeBounds(CUBE, ROOT_KEY)).toEqual(CUBE);
    expect(nodeBounds(CUBE, '1-1-0-1')).toEqual([1512, 2000, 0, 2024, 2512, 512]);
    expect(nodeBounds(CUBE, '3-7-2-0')).toEqual([1896, 2256, -512, 2024, 2384, -384]);
  });

  it('rejects keys outside the octree', () => {
    expect(() => nodeBounds(CUBE, '1-2-0-0')).toThrow('Bad EPT node key');
    expect(() => nodeBounds(CUBE, '1-0-0')).toThrow('Bad EPT node key');
  });

  it('computes point spacing', () => {
    expect(nodeSpacing(CUBE, 128, 0)).toBe(8);
    expect(nodeSpacing(CUBE, 128, 3)).toBe(1);
  });
});

describe('EptHierarchy', () => {
  it('lists the children that exist, from one file', async () => {
    const fetchFn = fakeFetch();
    const hierarchy = new EptHierarchy(BASE, fetchFn);
    expect(await hierarchy.getChildren(ROOT_KEY, signal)).toEqual([
      { key: '1-0-0-0', points: 50 },
      { key: '1-1-1-1', points: 40 },
    ]);
    expect(await hierarchy.getChildren('1-1-1-1', signal)).toEqual([]);
    expect(await hierarchy.getChildren('1-0-1-0', signal)).toEqual([]);
    expect(urls(fetchFn)).toEqual(['ept-hierarchy/0-0-0-0.json']);
  });

  it('loads a -1 subtree for the child count, once', async () => {
    const fetchFn = fakeFetch();
    const hierarchy = new EptHierarchy(BASE.slice(0, -1), fetchFn);
    const expected = [
      { key: '2-0-0-0', points: 30 },
      { key: '2-1-0-0', points: 7 },
    ];
    expect(await hierarchy.getChildren('1-0-0-0', signal)).toEqual(expected);
    expect(await hierarchy.getChildren('1-0-0-0', signal)).toEqual(expected);
    expect(await hierarchy.getChildren('2-0-0-0', signal)).toEqual([
      { key: '3-0-0-0', points: 20 },
      { key: '3-1-1-1', points: 10 },
    ]);
    expect(urls(fetchFn)).toEqual([
      'ept-hierarchy/0-0-0-0.json',
      'ept-hierarchy/2-0-0-0.json',
      'ept-hierarchy/3-1-1-1.json',
    ]);
  });

  it('walks through nested subtree files to a deep node', async () => {
    const hierarchy = new EptHierarchy(BASE, fakeFetch());
    expect(await hierarchy.getChildren('3-1-1-1', signal)).toEqual([{ key: '4-2-2-2', points: 5 }]);
    expect(await hierarchy.getChildren('4-2-2-2', signal)).toEqual([]);
  });

  it('shares concurrent loads of a file', async () => {
    const fetchFn = fakeFetch();
    const hierarchy = new EptHierarchy(BASE, fetchFn);
    const [first, second] = await Promise.all([
      hierarchy.getChildren('1-0-0-0', signal),
      hierarchy.getChildren('1-0-0-0', signal),
    ]);
    expect(second).toEqual(first);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('does not fetch when already aborted', async () => {
    const fetchFn = fakeFetch();
    const hierarchy = new EptHierarchy(BASE, fetchFn);
    await expect(hierarchy.getChildren(ROOT_KEY, AbortSignal.abort())).rejects.toThrow('aborted');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('aborts the request when its only caller aborts, and fetches again later', async () => {
    const { fetchFn, release } = heldFetch();
    const hierarchy = new EptHierarchy(BASE, fetchFn);
    const controller = new AbortController();
    const aborted = hierarchy.getChildren(ROOT_KEY, controller.signal);
    controller.abort();
    await expect(aborted).rejects.toThrow('aborted');
    expect(fetchFn.mock.calls[0][1]?.signal?.aborted).toBe(true);

    const retry = hierarchy.getChildren(ROOT_KEY, signal);
    release();
    expect(await retry).toHaveLength(2);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('keeps a shared request while another caller still wants it', async () => {
    const { fetchFn, release } = heldFetch();
    const hierarchy = new EptHierarchy(BASE, fetchFn);
    const controller = new AbortController();
    const aborted = hierarchy.getChildren(ROOT_KEY, controller.signal);
    const kept = hierarchy.getChildren(ROOT_KEY, signal);
    controller.abort();
    await expect(aborted).rejects.toThrow('aborted');
    release();
    expect(await kept).toHaveLength(2);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn.mock.calls[0][1]?.signal?.aborted).toBe(false);
  });

  it('does not cache a failed load', async () => {
    const fetchFn = fakeFetch().mockResolvedValueOnce(new Response('busy', { status: 503 }));
    const hierarchy = new EptHierarchy(BASE, fetchFn);
    await expect(hierarchy.getChildren(ROOT_KEY, signal)).rejects.toThrow('HTTP 503');
    expect(await hierarchy.getChildren(ROOT_KEY, signal)).toHaveLength(2);
  });
});

describe('EptCache', () => {
  it('loads each project once', async () => {
    const fetchFn = fakeFetch();
    const cache = new EptCache(fetchFn);
    const [first, second] = await Promise.all([
      cache.open(`${BASE}ept.json`, signal),
      cache.open(`${BASE}ept.json`, signal),
    ]);
    expect(second.hierarchy).toBe(first.hierarchy);
    expect(second.metadata).toBe(first.metadata);
    expect(first.hierarchy.baseUrl).toBe(BASE);
    await first.hierarchy.getChildren(ROOT_KEY, signal);
    await (await cache.open(`${BASE}ept.json`, signal)).hierarchy.getChildren(ROOT_KEY, signal);
    expect(urls(fetchFn)).toEqual(['ept.json', 'ept-hierarchy/0-0-0-0.json']);
  });
});
