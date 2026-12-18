import { describe, expect, it } from 'vitest';
import type { TileData, TileSource } from './geotiff.ts';
import { TileLoader, type TileKey } from './tileLoader.ts';

/** A source whose tiles resolve when the test says, recording requests and aborts. */
function source() {
  const pending = new Map<string, { resolve(t: TileData): void; reject(e: unknown): void; signal?: AbortSignal }>();
  const requested: string[] = [];
  const src: TileSource = {
    crs: {},
    bands: 1,
    nodata: null,
    valueRange: null,
    levels: [],
    tile: (l, x, y, signal) =>
      new Promise((resolve, reject) => {
        const key = `${l}/${x}/${y}`;
        requested.push(key);
        pending.set(key, { resolve, reject, signal });
      }),
  };
  const tile = (bytes: number): TileData => ({ width: 1, height: 1, data: new Uint8Array(bytes) });
  return { src, pending, requested, tile };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('TileLoader', () => {
  it('loads in order a few at a time, and keeps what it loaded', async () => {
    const { src, pending, requested, tile } = source();
    const loaded: TileKey[] = [];
    const loader = new TileLoader(src, { concurrency: 2, onTile: (k) => loaded.push(k) });
    loader.want([[0, 0, 0], [0, 1, 0], [0, 2, 0]]);
    expect(requested).toEqual(['0/0/0', '0/1/0']);
    pending.get('0/0/0')!.resolve(tile(4));
    await flush();
    expect(loaded).toEqual([[0, 0, 0]]);
    expect(requested).toEqual(['0/0/0', '0/1/0', '0/2/0']);
    expect(loader.get(0, 0, 0)?.data.length).toBe(4);
    // Already loaded: not requested again.
    loader.want([[0, 0, 0]]);
    expect(requested).toHaveLength(3);
  });

  it('aborts and drops tiles the view no longer wants', () => {
    const { src, pending, requested } = source();
    const loader = new TileLoader(src, { concurrency: 1, onTile: () => {} });
    loader.want([[0, 0, 0], [0, 1, 0]]);
    loader.want([[1, 0, 0]]);
    expect(pending.get('0/0/0')!.signal?.aborted).toBe(true);
    expect(requested).toEqual(['0/0/0', '1/0/0']);
    expect(loader.pending).toBe(1);
  });

  it('forgets the least recently used tiles past its byte budget', async () => {
    const { src, pending, tile } = source();
    const loader = new TileLoader(src, { maxBytes: 10, onTile: () => {} });
    loader.want([[0, 0, 0], [0, 1, 0], [0, 2, 0]]);
    pending.get('0/0/0')!.resolve(tile(4));
    pending.get('0/1/0')!.resolve(tile(4));
    await flush();
    loader.get(0, 0, 0);
    pending.get('0/2/0')!.resolve(tile(4));
    await flush();
    expect(loader.get(0, 1, 0)).toBeUndefined();
    expect(loader.get(0, 0, 0)).toBeDefined();
    expect(loader.get(0, 2, 0)).toBeDefined();
  });

  it('does not ask again for a tile that failed until told to', async () => {
    const { src, pending, requested } = source();
    const errors: TileKey[] = [];
    const loader = new TileLoader(src, { onTile: () => {}, onError: (k) => errors.push(k) });
    loader.want([[0, 0, 0]]);
    pending.get('0/0/0')!.reject(new Error('HTTP 500'));
    await flush();
    expect(errors).toEqual([[0, 0, 0]]);
    loader.want([[0, 0, 0]]);
    expect(requested).toHaveLength(1);
    loader.retryFailed();
    loader.want([[0, 0, 0]]);
    expect(requested).toHaveLength(2);
  });
});
