/** `shapefile-mesh` entries with `simplify`, with the real worker handler in place of workers. */
import { describe, expect, it } from 'vitest';
import { meshBounds, type MeshFeature } from '@data-exp-lab/layers';
import { fakeWorkers } from './__fixtures__/meshWorkers';
import { dbfBytes, multipatchShp, shxBytes, type Part, type Xyz } from './__fixtures__/shapefileBytes';
import { itemRecord, type DataReadContext, type OpenedData, type StreamSink } from './dataTypes';
import { createByteGate, meshWorkerCount } from './meshPool';
import { parseRange } from './range';
import { createShapefileMeshType, MAX_SHP_BYTES, shapefileMeshType } from './shapefileMesh';

const X = 1_000_000;
const Y = 2_000_000;

/** A flat grid of `cells` by `cells` squares, which simplifies to a few triangles. */
function sheet(cells: number, dx: number, z = -100): Part[] {
  const at = (i: number, j: number): Xyz => [X + dx + 10 * i, Y + 10 * j, z];
  const points: Xyz[] = [];
  for (let i = 0; i < cells; i++) {
    for (let j = 0; j < cells; j++) points.push(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j), at(i + 1, j + 1), at(i, j + 1));
  }
  return [{ type: 6, points }];
}

/** Cells per side of each record: not in order of size. */
const SIZES = [12, 2, 8, 1, 4, 10];
const RECORDS = SIZES.map((cells, k) => sheet(cells, 1000 * k));
const DBF = dbfBytes(
  [['NAME', 'C', 4]],
  SIZES.map((_, k) => [`f${k}`]),
);

const filesOf = (shp: Uint8Array): Record<string, Uint8Array> => ({ 'f.shp': shp, 'f.shx': shxBytes(shp), 'f.dbf': DBF });
const SHP = multipatchShp(RECORDS);
const FILES = filesOf(SHP);
const LISTED = Object.keys(FILES);
/** Each record's content and its header. */
const RECORD_BYTES = SIZES.map((c) => 8 + 44 + 8 + 24 * 6 * c * c + 16);

function context(files: Record<string, Uint8Array> = FILES, ranges: string[] = []): DataReadContext {
  return {
    read: async (path, init) => {
      const body = files[path];
      if (body === undefined) return new Response(null, { status: 404 });
      const header = init?.headers?.Range;
      const range = parseRange(header, body.length);
      if (path === 'f.shp') ranges.push(header ?? 'all');
      if (range === null || range === 'unsatisfiable') return new Response(body.slice());
      return new Response(body.slice(range.start, range.end + 1), {
        status: 206,
        headers: { 'content-range': `bytes ${range.start}-${range.end}/${body.length}` },
      });
    },
    transform: null,
    sceneCrs: async () => '+proj=longlat +datum=WGS84',
  };
}

function collector() {
  const got = { rows: [] as number[], progress: [] as [number, number][], warnings: [] as string[], features: [] as MeshFeature[] };
  const sink: StreamSink = {
    feature: (f) => {
      got.rows.push(f.row);
      got.features.push(f);
    },
    progress: (done, total) => got.progress.push([done, total]),
    warn: (message) => got.warnings.push(message),
  };
  return { got, sink };
}

interface Setup {
  workers?: number;
  maxBytesInFlight?: number;
  rangeBytes?: number;
}

async function open(options: Record<string, unknown> = {}, ctx = context(), setup: Setup = {}, listed = LISTED) {
  const fake = fakeWorkers();
  const type = createShapefileMeshType({ createWorker: fake.createWorker, workers: 2, rangeBytes: 1, ...setup });
  const opened = await type.open(listed, { simplify: 1, ...options }, ctx);
  if (opened.data.kind !== 'mesh') throw new Error('not a mesh');
  return { opened, features: opened.data.features, type, ...fake };
}

const stream = (opened: OpenedData, sink: StreamSink, signal = new AbortController().signal) => opened.stream!(sink, signal);

describe('a shapefile read feature by feature', () => {
  it('has its table and extent before any geometry', async () => {
    const ranges: string[] = [];
    const { opened, features, state } = await open({}, context(FILES, ranges));
    expect(ranges).toEqual(['bytes=0-99']);
    expect(state.created).toBe(0);
    expect(features).toEqual([]);
    expect(opened.rowOf).toHaveLength(0);
    expect(opened.table.rows).toBe(6);
    expect(opened.bounds).toEqual([X, X + 5100, Y, Y + 120, -100, -100]);
  });

  it('brings every feature, small ones first, simplified', async () => {
    const ranges: string[] = [];
    const { opened, features, state } = await open({}, context(FILES, ranges), { workers: 1 });
    const { got, sink } = collector();
    await stream(opened, sink);
    expect(got.rows).toEqual([3, 1, 4, 2, 5, 0]);
    expect(got.progress.at(-1)).toEqual([6, 6]);
    expect(got.warnings).toEqual([]);
    expect(features).toEqual(got.features);
    expect(Array.from(opened.rowOf)).toEqual(got.rows);
    expect(itemRecord(opened, 0)).toEqual({ NAME: 'f3' });
    expect(features.at(-1)!.mesh.indices.length / 3).toBeLessThan(2 * 12 * 12);
    expect(meshBounds(features.at(-1)!.mesh)).toEqual([X, X + 120, Y, Y + 120, -100, -100]);
    expect(ranges.slice(1)).toHaveLength(6);
    expect(Array.from(opened.mask({ kind: 'box', xmin: X, ymin: Y, xmax: X + 100, ymax: Y + 100 }))).toEqual([0, 0, 0, 0, 0, 1]);
    // Its workers are ended once nothing is being read.
    expect(state.terminated).toBe(state.created);
  });

  it('shares a request between neighboring records', async () => {
    const ranges: string[] = [];
    const { opened } = await open({}, context(FILES, ranges), { rangeBytes: 1 << 20 });
    const { got, sink } = collector();
    await stream(opened, sink);
    expect(ranges).toEqual(['bytes=0-99', `bytes=100-${SHP.length - 1}`]);
    expect(got.rows).toHaveLength(6);
  });

  it('reads only the records that `where` keeps', async () => {
    const ranges: string[] = [];
    const { opened } = await open({ where: { NAME: ['f1', 'f4'] } }, context(FILES, ranges), { rangeBytes: 1 << 20 });
    const { got, sink } = collector();
    await stream(opened, sink);
    expect(got.rows.sort()).toEqual([0, 1]);
    expect(ranges).toHaveLength(3);
    expect(got.progress.at(-1)).toEqual([2, 2]);
    expect(opened.table.rows).toBe(2);
  });

  it('converts z from metres', async () => {
    const { opened, features } = await open({ unit: 'm', where: { NAME: 'f1' } });
    await stream(opened, collector().sink);
    expect(meshBounds(features[0].mesh)[4]).toBeCloseTo(-100 / 0.3048, 3);
  });

  it('keeps the bytes in flight and the workers within their limits', async () => {
    const maxBytesInFlight = RECORD_BYTES[0] + RECORD_BYTES[1];
    let held = 0;
    let most = 0;
    const ctx = context();
    const { opened, state } = await open(
      {},
      {
        ...ctx,
        read: async (path, init) => {
          const response = await ctx.read(path, init);
          const range = path === 'f.shp' && parseRange(init?.headers?.Range, SHP.length);
          if (range && range !== 'unsatisfiable' && range.start >= 100) most = Math.max(most, (held += range.end - range.start + 1));
          return response;
        },
      },
      { workers: 2, maxBytesInFlight },
    );
    const { got, sink } = collector();
    // A record's bytes are let go when its worker answers, as its feature arrives.
    await stream(opened, {
      ...sink,
      feature: (f) => {
        held -= RECORD_BYTES[f.row];
        sink.feature(f);
      },
    });
    expect(got.rows).toHaveLength(6);
    expect(most).toBeLessThanOrEqual(maxBytesInFlight);
    expect(state.mostBusy).toBeLessThanOrEqual(2);
    expect(state.created).toBeLessThanOrEqual(2);
  });

  it('stops requests when aborted, and later reads only the rest', async () => {
    const ranges: string[] = [];
    const { opened, state } = await open({}, context(FILES, ranges), { workers: 1, maxBytesInFlight: 1 });
    const abort = new AbortController();
    const first = collector();
    await stream(
      opened,
      {
        ...first.sink,
        feature: (f) => {
          first.sink.feature(f);
          if (first.got.rows.length === 2) abort.abort();
        },
      },
      abort.signal,
    );
    expect(first.got.rows).toEqual([3, 1]);
    const asked = ranges.length;
    const posted = state.posted;
    await new Promise((r) => setTimeout(r, 20));
    expect(ranges).toHaveLength(asked);
    expect(state.posted).toBe(posted);
    expect(state.terminated).toBe(state.created);

    ranges.length = 0;
    const second = collector();
    await stream(opened, second.sink);
    expect(second.got.rows).toEqual([4, 2, 5, 0]);
    expect(ranges).toHaveLength(4);
    expect(Array.from(opened.rowOf)).toEqual([3, 1, 4, 2, 5, 0]);
  });

  it('goes on past a corrupt record', async () => {
    const shp = SHP.slice();
    const at = 100 + RECORD_BYTES[0] + RECORD_BYTES[1];
    // The third record's part count.
    new DataView(shp.buffer).setInt32(at + 8 + 36, 1_000_000, true);
    for (const rangeBytes of [1, 1 << 20]) {
      const { opened } = await open({}, context(filesOf(shp)), { rangeBytes });
      const { got, sink } = collector();
      await stream(opened, sink);
      expect(got.rows.sort()).toEqual([0, 1, 3, 4, 5]);
      expect(got.warnings).toHaveLength(1);
      expect(got.warnings[0]).toMatch(/^record 3 is not drawn: .*impossible counts/);
      expect(got.progress.at(-1)).toEqual([6, 6]);
    }
  });

  it('goes on past a failed request and a record the index puts outside the file', async () => {
    const shx = shxBytes(SHP);
    new DataView(shx.buffer).setInt32(104, 1_000_000);
    const ctx = context({ ...FILES, 'f.shx': shx });
    let failed = false;
    const { opened } = await open(
      {},
      {
        ...ctx,
        read: async (path, init) => {
          if (path === 'f.shp' && init?.headers?.Range !== 'bytes=0-99' && !failed) {
            failed = true;
            return new Response(null, { status: 500 });
          }
          return ctx.read(path, init);
        },
      },
    );
    const { got, sink } = collector();
    await stream(opened, sink);
    expect(got.rows).toHaveLength(4);
    expect(got.warnings).toEqual(['record 1 is not drawn: the .shx puts it outside the .shp', 'record 4 is not drawn: HTTP 500']);
    expect(got.progress.at(-1)).toEqual([6, 6]);
  });

  it('refuses a 200 answer to a request for records, without reading it', async () => {
    const ctx = context();
    let pulls = 0;
    let cancelled = 0;
    const ignoring: DataReadContext = {
      ...ctx,
      read: async (path, init) => {
        if (path !== 'f.shp' || init?.headers?.Range === 'bytes=0-99') return ctx.read(path, init);
        const body = new ReadableStream<Uint8Array>(
          {
            pull: (c) => {
              pulls++;
              c.enqueue(new Uint8Array(1024));
            },
            cancel: () => void cancelled++,
          },
          { highWaterMark: 0 },
        );
        return new Response(body);
      },
    };
    const { opened, state } = await open({}, ignoring);
    await expect(stream(opened, collector().sink)).rejects.toThrow('ignores Range requests');
    expect(pulls).toBe(0);
    expect(cancelled).toBeGreaterThan(0);
    expect(state.posted).toBe(0);
  });

  it('refuses a server that answers the header with the whole file', async () => {
    let pulls = 0;
    const ignoring: DataReadContext = {
      ...context(),
      read: async () => new Response(new ReadableStream<Uint8Array>({ pull: () => void pulls++ }, { highWaterMark: 0 })),
    };
    await expect(open({}, ignoring)).rejects.toThrow('ignores Range requests');
    expect(pulls).toBe(0);
  });

  it('needs the .shx and a positive error', async () => {
    await expect(open({}, context(), {}, ['f.shp', 'f.dbf'])).rejects.toThrow('needs the .shx');
    for (const simplify of [0, -1, '50', NaN]) await expect(open({ simplify })).rejects.toThrow('option simplify');
  });

  it('has no size limit, unlike a whole read, which suggests it', async () => {
    const size = MAX_SHP_BYTES + 1;
    const ctx = context();
    const large: DataReadContext = {
      ...ctx,
      read: async (path, init) => {
        const response = await ctx.read(path, init);
        if (path !== 'f.shp') return response;
        return new Response(response.body, { status: 206, headers: { 'content-range': `bytes 0-99/${size}` } });
      },
    };
    await expect(shapefileMeshType.open(LISTED, {}, large)).rejects.toThrow('"simplify"');
    expect((await open({}, large)).opened.table.rows).toBe(6);
    expect(await shapefileMeshType.extent!(LISTED, { simplify: 50 }, large)).not.toBeNull();
  });
});

describe('the limits', () => {
  it('uses at most 4 workers, fewer on small machines', () => {
    expect(meshWorkerCount(32, 16)).toBe(4);
    expect(meshWorkerCount(3, 16)).toBe(2);
    expect(meshWorkerCount(1, 16)).toBe(1);
    expect(meshWorkerCount(32, 4)).toBe(2);
  });

  it('grants more bytes than the limit only when nothing else is held', async () => {
    const gate = createByteGate(100, 8);
    const signal = new AbortController().signal;
    const small = await gate.acquire(10, signal);
    let large = false;
    const waiting = gate.acquire(500, signal).then((lease) => {
      large = true;
      return lease;
    });
    await new Promise((r) => setTimeout(r, 1));
    expect(large).toBe(false);
    small.close();
    (await waiting).close();
    expect(large).toBe(true);
  });
});

describe('a simplified feature in full detail', () => {
  it('is read by its byte range, as published', async () => {
    const ranges: string[] = [];
    const { opened, features } = await open({}, context(FILES, ranges));
    await stream(opened, collector().sink);
    const simplified = features.find((f) => f.row === 2)!;
    ranges.length = 0;
    const full = await opened.fullDetail!(2, new AbortController().signal);
    expect(full.indices.length / 3).toBe(2 * SIZES[2] * SIZES[2]);
    expect(simplified.mesh.indices.length).toBeLessThan(full.indices.length);
    expect(ranges).toHaveLength(1);
    const [from, to] = ranges[0].slice('bytes='.length).split('-').map(Number);
    expect(to - from + 1).toBe(RECORD_BYTES[2]);
  });

  it('converts metres, and fails on a bad row or an abort', async () => {
    const { opened } = await open({ unit: 'm' });
    const full = await opened.fullDetail!(0, new AbortController().signal);
    expect(full.origin[2] + full.positions[2]).toBeCloseTo(-100 / 0.3048, 2);
    await expect(opened.fullDetail!(99, new AbortController().signal)).rejects.toThrow('no feature');
    await expect(opened.fullDetail!(0, AbortSignal.abort(new Error('stop')))).rejects.toThrow('stop');
  });

  it('is not offered for a file read whole', async () => {
    const type = createShapefileMeshType({ createWorker: fakeWorkers().createWorker, workers: 1 });
    expect((await type.open(LISTED, {}, context())).fullDetail).toBeUndefined();
  });
});
