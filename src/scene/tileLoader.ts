import type { TileData, TileSource } from '../geo/geotiff';

export type TileKey = [level: number, tx: number, ty: number];

/** About 340 RGB tiles of 256 × 256. */
export const DEFAULT_TILE_CACHE_BYTES = 64 * 1024 * 1024;

const keyOf = ([l, x, y]: TileKey): string => `${l}/${x}/${y}`;

export interface TileLoaderOptions {
  /** Bytes of tile data kept, most recently used first. */
  maxBytes?: number;
  /** Tiles requested at once. */
  concurrency?: number;
  onTile(key: TileKey): void;
  onError?(key: TileKey, err: unknown): void;
}

/**
 * Loads the tiles a view wants, a few at a time and in its order, and keeps recent ones. A tile the
 * view stops wanting is dropped from the queue, or its request aborted. A tile that failed is not
 * asked for again until {@link retryFailed}.
 */
export class TileLoader {
  private readonly source: TileSource;
  private readonly opts: Required<Omit<TileLoaderOptions, 'onError'>> & Pick<TileLoaderOptions, 'onError'>;
  private readonly cache = new Map<string, TileData>();
  private cachedBytes = 0;
  private queue: TileKey[] = [];
  private readonly inFlight = new Map<string, AbortController>();
  private readonly failed = new Set<string>();
  private disposed = false;

  constructor(source: TileSource, opts: TileLoaderOptions) {
    this.source = source;
    this.opts = { maxBytes: DEFAULT_TILE_CACHE_BYTES, concurrency: 6, ...opts };
  }

  get(level: number, tx: number, ty: number): TileData | undefined {
    const key = `${level}/${tx}/${ty}`;
    const tile = this.cache.get(key);
    if (tile) {
      // Most recently used last.
      this.cache.delete(key);
      this.cache.set(key, tile);
    }
    return tile;
  }

  /** Bytes of tile data cached. */
  get bytes(): number {
    return this.cachedBytes;
  }

  /** Requests in flight and queued. */
  get pending(): number {
    return this.inFlight.size + this.queue.length;
  }

  /** The tiles wanted now, most wanted first; replaces what was wanted before. */
  want(keys: readonly TileKey[]): void {
    if (this.disposed) return;
    const wanted = new Set(keys.map(keyOf));
    for (const [key, ctrl] of this.inFlight) {
      if (!wanted.has(key)) {
        ctrl.abort();
        this.inFlight.delete(key);
      }
    }
    this.queue = keys.filter((k) => {
      const key = keyOf(k);
      return !this.cache.has(key) && !this.inFlight.has(key) && !this.failed.has(key);
    });
    this.pump();
  }

  retryFailed(): void {
    this.failed.clear();
  }

  dispose(): void {
    this.disposed = true;
    for (const ctrl of this.inFlight.values()) ctrl.abort();
    this.inFlight.clear();
    this.queue = [];
    this.cache.clear();
    this.cachedBytes = 0;
  }

  private pump(): void {
    while (!this.disposed && this.inFlight.size < this.opts.concurrency && this.queue.length > 0) {
      const k = this.queue.shift()!;
      const key = keyOf(k);
      const ctrl = new AbortController();
      this.inFlight.set(key, ctrl);
      this.source.tile(k[0], k[1], k[2], ctrl.signal).then(
        (tile) => {
          if (this.inFlight.get(key) !== ctrl) return;
          this.inFlight.delete(key);
          this.store(key, tile);
          this.opts.onTile(k);
          this.pump();
        },
        (err: unknown) => {
          if (this.inFlight.get(key) !== ctrl) return;
          this.inFlight.delete(key);
          this.failed.add(key);
          this.opts.onError?.(k, err);
          this.pump();
        },
      );
    }
  }

  private store(key: string, tile: TileData): void {
    this.cache.set(key, tile);
    this.cachedBytes += tile.data.byteLength;
    for (const [old, t] of this.cache) {
      if (this.cachedBytes <= this.opts.maxBytes || old === key) break;
      this.cache.delete(old);
      this.cachedBytes -= t.data.byteLength;
    }
  }
}
