import { readFileSync } from 'node:fs';
import { createLazPerf } from 'laz-perf';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createSceneTransform, type SceneTransform } from '@data-exp-lab/geo';
import type { Vec3 } from '@data-exp-lab/core';
import type { Progress, RemoteFetch } from '../types.ts';
import { createEptFetcher, type EptWorker } from './fetch.ts';
import { createHandler, type WorkerRequest } from './handler.ts';
import { NODE_CONCURRENCY } from './pipeline.ts';
import type { EptPlan } from './plan.ts';

/** A WGS84 transverse Mercator in US feet. */
const SYNTHETIC_PRJ =
  'PROJCS["Synthetic_Transverse_Mercator",' +
  'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],' +
  'PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],' +
  'PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",0.0],PARAMETER["False_Northing",0.0],' +
  'PARAMETER["Central_Meridian",-88.3],PARAMETER["Scale_Factor",1.0],' +
  'PARAMETER["Latitude_Of_Origin",39.3],' +
  'UNIT["Foot_US",0.3048006096012192]]';

const BASE = 'https://example.invalid/IL_Made_Up_2021/';
const laz = readFileSync(new URL('./__fixtures__/synthetic.laz', import.meta.url));
const lazResponse = () => new Response(new Uint8Array(laz));
const origin: Vec3 = [0, 0, 0];

let transform: SceneTransform;
beforeAll(async () => {
  transform = await createSceneTransform(SYNTHETIC_PRJ);
});

function plan(count: number, groundOnly = false): EptPlan {
  const metadata = { scale: [0.01, 0.01, 0.01], offset: [-9_815_000, 4_870_000, 100] };
  const nodes = Array.from({ length: count }, (_, i) => ({ key: `5-${i}-0-0`, points: 400 }));
  return {
    selections: [{ project: { eptUrl: `${BASE}ept.json` }, ept: { metadata, hierarchy: { baseUrl: BASE } }, nodes }],
    groundOnly,
  } as unknown as EptPlan;
}

/** A Worker stand-in that runs the real handler, with messages delivered asynchronously. */
function fakeWorkers(fetchFn: RemoteFetch) {
  const sent: WorkerRequest[] = [];
  const workers: (EptWorker & { terminate: ReturnType<typeof vi.fn<() => void>> })[] = [];
  const create = () => {
    const worker: (typeof workers)[number] = {
      onmessage: null,
      onerror: null,
      terminate: vi.fn<() => void>(),
      postMessage(request) {
        sent.push(request);
        queueMicrotask(() => handle(request));
      },
    };
    const handle = createHandler({ createLazPerf: () => createLazPerf(), fetch: fetchFn }, (response) =>
      queueMicrotask(() => worker.onmessage?.({ data: response } as MessageEvent)),
    );
    workers.push(worker);
    return worker;
  };
  const record = vi.fn<(eptUrl: string, bytes: number, points: number) => void>();
  return { fetcher: createEptFetcher(create, record), sent, workers, record };
}

const signal = new AbortController().signal;

describe('fetchEptPoints', () => {
  it('loads every node with limited concurrency and reports progress', async () => {
    let active = 0;
    let peak = 0;
    const fetchFn = vi.fn<RemoteFetch>(async () => {
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active--;
      return lazResponse();
    });
    const { fetcher, workers, record } = fakeWorkers(fetchFn);
    const progress: Progress[] = [];
    const data = await fetcher(plan(10, true), { transform, origin }, signal, (p) => progress.push(p));

    expect(data.elevations.length).toBe(1600);
    expect(data.positions.length).toBe(4800);
    expect(data.origin).toEqual(origin);
    expect(peak).toBe(NODE_CONCURRENCY);
    expect(fetchFn.mock.calls[0][0]).toBe(`${BASE}ept-data/5-0-0-0.laz`);
    expect(progress[0]).toEqual({ loaded: 0, total: 10, unit: 'tiles', points: 0 });
    expect(progress.at(-1)).toEqual({ loaded: 10, total: 10, unit: 'tiles', points: 1600 });
    // Hierarchy counts, before the ground filter.
    expect(record).toHaveBeenCalledWith(`${BASE}ept.json`, 10 * laz.byteLength, 4000);

    await fetcher(plan(1), { transform, origin }, signal, () => {});
    expect(workers).toHaveLength(1);
    await fetcher(plan(1), { transform, origin: [1, 0, 0] }, signal, () => {});
    expect(workers).toHaveLength(2);
    expect(workers[0].terminate).toHaveBeenCalled();
  });

  it('aborts the requests in the worker', async () => {
    const aborted: string[] = [];
    const fetchFn = vi.fn<RemoteFetch>(
      (url, init) =>
        new Promise((_, reject) => {
          init?.signal?.addEventListener('abort', () => {
            aborted.push(url);
            reject(init.signal?.reason);
          });
        }),
    );
    const { fetcher, sent } = fakeWorkers(fetchFn);
    const job = new AbortController();
    const result = fetcher(plan(8), { transform, origin }, job.signal, () => {});
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(NODE_CONCURRENCY));
    job.abort();

    await expect(result).rejects.toThrow('abort');
    await vi.waitFor(() => expect(aborted).toHaveLength(NODE_CONCURRENCY));
    expect(sent.at(-1)).toMatchObject({ type: 'abort' });
    expect(fetchFn).toHaveBeenCalledTimes(NODE_CONCURRENCY);
  });

  it.each([
    ['missing', 404, 'HTTP 404'],
    ['not a LAZ file', 200, 'Failed to decode'],
  ])('rejects on a bad node (%s) and replaces the worker', async (body, status, message) => {
    const fetchFn = vi
      .fn<RemoteFetch>(async () => lazResponse())
      .mockResolvedValueOnce(new Response(body, { status }));
    const { fetcher, workers } = fakeWorkers(fetchFn);
    await expect(fetcher(plan(1), { transform, origin }, signal, () => {})).rejects.toThrow(message);
    expect(workers[0].terminate).toHaveBeenCalled();
    await expect(fetcher(plan(1), { transform, origin }, signal, () => {})).resolves.toBeDefined();
    expect(workers).toHaveLength(2);
  });

  it('rejects when the worker itself fails', async () => {
    const { fetcher, workers } = fakeWorkers(() => new Promise(() => {}));
    const result = fetcher(plan(1), { transform, origin }, signal, () => {});
    workers[0].onerror?.({ message: 'boom' } as ErrorEvent);
    await expect(result).rejects.toThrow('boom');
  });

  it('keeps only the points inside the view and outside newer projects', async () => {
    const { fetcher } = fakeWorkers(async () => lazResponse());
    // The fixture's x runs from 1.23 to 48.73 past -9,815,000 in 20 columns; y from -45.67 to -12.42 past 4,870,000.
    const [x0, y0] = [-9_815_000, 4_870_000];
    const left = [
      [x0, y0 - 50],
      [x0 + 25, y0 - 50],
      [x0 + 25, y0],
      [x0, y0],
    ];
    const all = (await fetcher(plan(1), { transform, origin }, signal, () => {})).elevations.length;
    const inView = await fetcher({ ...plan(1), quad: left } as EptPlan, { transform, origin }, signal, () => {});
    expect(inView.elevations.length).toBe(all / 2);

    const covered = plan(1);
    covered.selections[0].exclude = [[left]];
    const outside = await fetcher(covered, { transform, origin }, signal, () => {});
    expect(outside.elevations.length).toBe(all / 2);
    const xs = Array.from({ length: outside.elevations.length }, (_, i) => outside.positions[3 * i]);
    const [leftEdge] = transform.toScene(x0 + 25, y0 - 30);
    expect(Math.min(...xs)).toBeGreaterThan(leftEdge);
  });

  it('needs no worker for an empty plan', async () => {
    const { fetcher, workers } = fakeWorkers(async () => lazResponse());
    const data = await fetcher(plan(0), { transform, origin }, signal, () => {});
    expect(data.elevations.length).toBe(0);
    expect(workers).toHaveLength(0);
  });
});
