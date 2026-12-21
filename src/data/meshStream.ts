/** Reads the records of a large multipatch `.shp` by byte ranges and simplifies them in workers. */
import { planRecordReads, recordFromRange, type ReadRange, type RecordEntry, type ShxIndex } from '@data-exp-lab/formats';
import type { DataReadContext } from './dataTypes.ts';
import type { ByteGate, ByteLease, MeshPool, SimplifiedRecord } from './meshPool.ts';

const RECORD_HEADER_BYTES = 8;

export interface MeshStreamRequest {
  shp: string;
  index: ShxIndex;
  /** The 0-based records still wanted. */
  wanted: ReadonlySet<number>;
  read: DataReadContext['read'];
  /** Of the worker's request: see `MeshWorkerRequest`. */
  maxError: number;
  scale: [number, number, number];
  rangeBytes: number;
  /** Each wanted record ends in one of these two, unless the stream is aborted. */
  onRecord(index: number, result: SimplifiedRecord): void;
  onFailure(index: number, message: string): void;
}

/** The server cannot answer for part of a file, so the file cannot be read this way. */
class RangeIgnoredError extends Error {}

export const rangeIgnored = (file: string): string => `${file}: the server ignores Range requests, which "simplify" needs to read the file in parts`;

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

async function readRange(request: Pick<MeshStreamRequest, 'shp' | 'read'>, { offset, length }: ReadRange, signal: AbortSignal): Promise<Uint8Array> {
  const response = await request.read(request.shp, { headers: { Range: `bytes=${offset}-${offset + length - 1}` }, signal });
  const discard = () => void response.body?.cancel().catch(() => {});
  if (response.status !== 206) {
    discard();
    if (response.status === 200) throw new RangeIgnoredError(rangeIgnored(request.shp));
    throw new Error(`HTTP ${response.status}`);
  }
  if (signal.aborted) {
    discard();
    signal.throwIfAborted();
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('the response has no body');
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const out = new Uint8Array(length);
    let at = 0;
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      if (value.length > length - at) {
        cancel();
        throw new Error(`more than the ${length} bytes asked for came back`);
      }
      out.set(value, at);
      at += value.length;
    }
    if (at !== length) throw new Error(`${at} of the ${length} bytes asked for came back`);
    return out;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

/**
 * Each record of a range in a buffer of its own, to be transferred to a worker. A range of one
 * record is handed over whole, so a large one is not copied.
 */
function contents(request: MeshStreamRequest, range: ReadRange, bytes: Uint8Array): { record: RecordEntry; content: Uint8Array }[] {
  const out: { record: RecordEntry; content: Uint8Array }[] = [];
  for (const record of range.records) {
    try {
      const view = recordFromRange(range, bytes, record);
      out.push({ record, content: range.records.length === 1 ? view : view.slice() });
    } catch (error) {
      request.onFailure(record.index, messageOf(error));
    }
  }
  return out;
}

async function streamRange(request: MeshStreamRequest, pool: MeshPool, range: ReadRange, lease: ByteLease, signal: AbortSignal): Promise<void> {
  let records: ReturnType<typeof contents>;
  try {
    records = contents(request, range, await readRange(request, range, signal));
  } catch (error) {
    if (error instanceof RangeIgnoredError) throw error;
    if (!signal.aborted) for (const r of range.records) request.onFailure(r.index, messageOf(error));
    return;
  } finally {
    lease.fetched();
  }
  await Promise.all(
    records.map(async ({ record, content }) => {
      const { maxError, scale } = request;
      try {
        const result = await pool.simplify({ content, maxError, scale }, signal);
        if (!signal.aborted) request.onRecord(record.index, result);
      } catch (error) {
        if (!signal.aborted) request.onFailure(record.index, messageOf(error));
      } finally {
        lease.release(RECORD_HEADER_BYTES + record.length);
      }
    }),
  );
}

/** One record (0-based), read by its byte range and parsed in a worker, not simplified. */
export async function readFullRecord(
  request: Pick<MeshStreamRequest, 'shp' | 'index' | 'read'>,
  record: number,
  pool: MeshPool,
  gate: ByteGate,
  signal: AbortSignal,
): Promise<SimplifiedRecord> {
  const [range] = planRecordReads(request.index, { maxBytes: 1, include: (i) => i === record });
  if (!range) throw new Error(`there is no record ${record + 1}`);
  const release = pool.retain();
  try {
    const lease = await gate.acquire(range.length, signal);
    try {
      const bytes = await readRange(request, range, signal);
      lease.fetched();
      return await pool.simplify({ content: recordFromRange(range, bytes, range.records[0]) }, signal);
    } finally {
      lease.close();
    }
  } finally {
    release();
  }
}

/**
 * Resolves when every wanted record has been reported, or when `signal` aborts. Rejects if the
 * file cannot be read in parts.
 */
export async function streamMeshRecords(request: MeshStreamRequest, pool: MeshPool, gate: ByteGate, signal: AbortSignal): Promise<void> {
  const stop = new AbortController();
  const onAbort = () => stop.abort(signal.reason);
  if (signal.aborted) return;
  signal.addEventListener('abort', onAbort, { once: true });
  const release = pool.retain();
  const running = new Set<Promise<void>>();
  let fatal: unknown;
  try {
    const ranges = planRecordReads(request.index, { maxBytes: request.rangeBytes, include: (i) => request.wanted.has(i) });
    for (const range of ranges) {
      let lease: ByteLease;
      try {
        lease = await gate.acquire(range.length, stop.signal);
      } catch {
        break;
      }
      const task: Promise<void> = streamRange(request, pool, range, lease, stop.signal)
        .catch((error: unknown) => {
          fatal ??= error;
          stop.abort();
        })
        .finally(() => {
          lease.close();
          running.delete(task);
        });
      running.add(task);
    }
    await Promise.all(running);
  } finally {
    signal.removeEventListener('abort', onAbort);
    release();
  }
  if (fatal) throw fatal;
}
