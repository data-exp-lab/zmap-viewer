/**
 * Which mesh features are drawn as published, or being fetched so: view state, never in the
 * document. Only a few are at once; past a limit, the one asked for longest ago goes back.
 */
import type { TriangleMesh } from '@data-exp-lab/formats';
import { triangleCount } from '@data-exp-lab/layers';

export const MAX_FULL_FEATURES = 3;
export const MAX_FULL_TRIANGLES = 2_000_000;

export type DetailState = 'simplified' | 'loading' | 'full';

export interface DetailSource {
  load(signal: AbortSignal): Promise<TriangleMesh>;
  show(mesh: TriangleMesh): void;
  /** Back to the simplified mesh; only called after `show`. */
  hide(): void;
}

interface Item {
  layer: string;
  row: number;
  source: DetailSource;
  /** While loading. */
  job: AbortController | null;
  triangles: number;
}

export interface DetailLimits {
  features?: number;
  triangles?: number;
}

/** `changed` is called with the layer of each feature whose state or error changed. */
export function createFullDetail(changed: (layer: string) => void, { features = MAX_FULL_FEATURES, triangles = MAX_FULL_TRIANGLES }: DetailLimits = {}) {
  /** In the order asked for. */
  const items = new Map<string, Item>();
  const errors = new Map<string, { layer: string; message: string }>();
  const keyOf = (layer: string, row: number): string => JSON.stringify([layer, row]);

  function drop(item: Item): void {
    items.delete(keyOf(item.layer, item.row));
    if (item.job) item.job.abort();
    else item.source.hide();
    changed(item.layer);
  }

  async function load(item: Item, signal: AbortSignal): Promise<void> {
    try {
      const mesh = await item.source.load(signal);
      if (signal.aborted) return;
      const n = triangleCount(mesh);
      if (n === 0) throw new Error('it has no triangles');
      if (n > triangles) throw new Error(`it has ${n.toLocaleString()} triangles, over the ${triangles.toLocaleString()} shown in full detail at once`);
      let total = n;
      for (const other of items.values()) total += other.triangles;
      for (const other of [...items.values()]) {
        if (total <= triangles) break;
        if (other === item || other.job) continue;
        total -= other.triangles;
        drop(other);
      }
      item.source.show(mesh);
      item.job = null;
      item.triangles = n;
      changed(item.layer);
    } catch (error) {
      if (signal.aborted) return;
      console.warn(error);
      const key = keyOf(item.layer, item.row);
      items.delete(key);
      errors.set(key, { layer: item.layer, message: error instanceof Error ? error.message : String(error) });
      changed(item.layer);
    }
  }

  return {
    state(layer: string, row: number): DetailState {
      const item = items.get(keyOf(layer, row));
      return item ? (item.job ? 'loading' : 'full') : 'simplified';
    },

    /** Why the last request for the feature failed, or empty. */
    error: (layer: string, row: number): string => errors.get(keyOf(layer, row))?.message ?? '',

    request(layer: string, row: number, source: DetailSource): Promise<void> {
      const key = keyOf(layer, row);
      if (items.has(key)) return Promise.resolve();
      errors.delete(key);
      for (const oldest of items.values()) {
        if (items.size < features) break;
        drop(oldest);
      }
      const job = new AbortController();
      const item: Item = { layer, row, source, job, triangles: 0 };
      items.set(key, item);
      changed(layer);
      return load(item, job.signal);
    },

    simplify(layer: string, row: number): void {
      const item = items.get(keyOf(layer, row));
      if (item) drop(item);
    },

    /** Ends the requests still loading for features of `layer` that `keep` rejects. */
    cancel(layer: string, keep: (row: number) => boolean = () => false): void {
      for (const item of [...items.values()]) if (item.layer === layer && item.job && !keep(item.row)) drop(item);
    },

    /** Forgets everything of a layer that is going away. */
    forget(layer: string): void {
      for (const item of [...items.values()]) if (item.layer === layer) drop(item);
      for (const [key, e] of errors) if (e.layer === layer) errors.delete(key);
    },
  };
}
