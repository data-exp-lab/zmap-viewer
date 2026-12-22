/** A few mesh workers, and a limit on the bytes read and parsed at once. All streams share both. */
import type { MeshWorkerRequest, MeshWorkerResponse } from '@data-exp-lab/layers';

export interface MeshWorker {
  postMessage(request: MeshWorkerRequest, transfer: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<MeshWorkerResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

export type SimplifiedRecord = Extract<MeshWorkerResponse, { type: 'done' }>;

/** At most 4, one core left for the page, and 2 where memory is short. */
export function meshWorkerCount(cores = 4, memoryGb = 8): number {
  return Math.max(1, Math.min(memoryGb <= 4 ? 2 : 4, cores - 1));
}

interface Waiter<T> {
  grant(value: T): void;
}

/** Waits in `queue`; an abort leaves it and rejects. */
function queued<T, W extends Waiter<T>>(queue: W[], signal: AbortSignal, waiter: (grant: (value: T) => void) => W, pump: () => void): Promise<T> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const onAbort = () => {
      queue.splice(queue.indexOf(entry), 1);
      reject(signal.reason);
      pump();
    };
    const entry = waiter((value) => {
      signal.removeEventListener('abort', onAbort);
      resolve(value);
    });
    signal.addEventListener('abort', onAbort, { once: true });
    queue.push(entry);
    pump();
  });
}

export function createMeshPool(createWorker: () => MeshWorker, size: number) {
  const idle: MeshWorker[] = [];
  const waiting: Waiter<MeshWorker | Error>[] = [];
  let busy = 0;
  let users = 0;
  let lastId = 0;

  function pump(): void {
    while (waiting.length && busy < size) {
      let worker: MeshWorker;
      try {
        worker = idle.pop() ?? createWorker();
      } catch (error) {
        waiting.shift()!.grant(new Error(`the mesh worker did not start: ${String(error)}`));
        continue;
      }
      busy++;
      waiting.shift()!.grant(worker);
    }
  }

  function done(worker: MeshWorker, reusable: boolean): void {
    busy--;
    worker.onmessage = null;
    worker.onerror = null;
    if (reusable && users > 0) idle.push(worker);
    else worker.terminate();
    pump();
  }

  return {
    /** Keeps the workers alive until the returned function is called. */
    retain(): () => void {
      users++;
      return () => {
        if (--users === 0) for (const w of idle.splice(0)) w.terminate();
      };
    },

    /** Simplifies one record. Aborting ends the worker doing it, which may be in the middle of it. */
    async simplify(request: Omit<MeshWorkerRequest, 'type' | 'id'>, signal: AbortSignal): Promise<SimplifiedRecord> {
      const worker = await queued<MeshWorker | Error, Waiter<MeshWorker | Error>>(waiting, signal, (grant) => ({ grant }), pump);
      if (worker instanceof Error) throw worker;
      return new Promise((resolve, reject) => {
        const finish = (reusable: boolean) => {
          signal.removeEventListener('abort', onAbort);
          done(worker, reusable);
        };
        const onAbort = () => {
          finish(false);
          reject(signal.reason);
        };
        if (signal.aborted) return onAbort();
        signal.addEventListener('abort', onAbort, { once: true });
        const id = ++lastId;
        worker.onmessage = ({ data: response }) => {
          if (response.id !== id) return;
          finish(true);
          if (response.type === 'done') resolve(response);
          else reject(new Error(response.message));
        };
        worker.onerror = (event) => {
          finish(false);
          reject(new Error(`the mesh worker failed: ${event.message || 'unknown error'}`));
        };
        worker.postMessage({ type: 'simplify', id, ...request }, [request.content.buffer]);
      });
    },
  };
}

export type MeshPool = ReturnType<typeof createMeshPool>;

export interface ByteLease {
  /** The request is answered, so another may start. */
  fetched(): void;
  /** Some of the bytes are no longer held. */
  release(bytes: number): void;
  /** Releases whatever is left. */
  close(): void;
}

/**
 * Limits the bytes held and the requests running at once, granting them in the order asked. More
 * than `maxBytes` is granted only when nothing else is held.
 */
export function createByteGate(maxBytes: number, maxRequests: number) {
  const waiting: (Waiter<ByteLease> & { bytes: number })[] = [];
  let held = 0;
  let requests = 0;

  function lease(bytes: number): ByteLease {
    let left = bytes;
    let requesting = true;
    held += bytes;
    requests++;
    const fetched = () => {
      if (!requesting) return;
      requesting = false;
      requests--;
      pump();
    };
    const release = (n: number) => {
      const part = Math.min(n, left);
      left -= part;
      held -= part;
      pump();
    };
    return {
      fetched,
      release,
      close: () => {
        fetched();
        release(left);
      },
    };
  }

  function pump(): void {
    while (waiting.length && requests < maxRequests && (held === 0 || held + waiting[0].bytes <= maxBytes)) {
      const next = waiting.shift()!;
      next.grant(lease(next.bytes));
    }
  }

  return {
    acquire: (bytes: number, signal: AbortSignal): Promise<ByteLease> =>
      queued<ByteLease, Waiter<ByteLease> & { bytes: number }>(waiting, signal, (grant) => ({ grant, bytes }), pump),
  };
}

export type ByteGate = ReturnType<typeof createByteGate>;
