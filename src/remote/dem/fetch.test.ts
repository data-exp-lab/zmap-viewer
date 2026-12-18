import { writeArrayBuffer } from 'geotiff';
import { describe, expect, it, vi } from 'vitest';
import type { RemoteFetch } from '@data-exp-lab/remote';
import { fetchDemGrid } from './fetch';
import type { DemRequest } from './plan';

const request: DemRequest = {
  url: 'https://example.test/exportImage',
  bbox: [-9_900_000, 4_800_000, -9_899_970, 4_800_020],
  width: 3,
  height: 2,
};
const pixels = [500.5, 0, 612, -4, NaN, 279];
const expected = [500.5, NaN, 612, NaN, NaN, 279];

function tiff(tags: Record<string, number[]>): ArrayBuffer {
  return writeArrayBuffer(new Float32Array(pixels), {
    width: 3,
    height: 2,
    ProjectedCSTypeGeoKey: 3857,
    ...tags,
  });
}

function respond(body: BodyInit, type: string, status = 200): RemoteFetch {
  return async () => new Response(body, { status, headers: { 'content-type': type } });
}

const signal = new AbortController().signal;

describe('fetchDemGrid', () => {
  it('takes the position from the tags and masks missing values', async () => {
    const data = tiff({ ModelTiepoint: [1, 1, 0, -9_800_000, 4_700_000, 0], ModelPixelScale: [4, 5, 0] });
    const fetchFn = vi.fn(respond(data, 'image/tiff'));
    const grid = await fetchDemGrid({ request }, fetchFn, signal);
    expect(fetchFn).toHaveBeenCalledWith(request.url, { signal });
    expect(grid).toMatchObject({ width: 3, height: 2, x0: -9_800_004, y0: 4_700_005, dx: 4, dy: 5 });
    expect(grid.values).toBeInstanceOf(Float32Array);
    expect(Array.from(grid.values)).toEqual(expected);
  });

  it('falls back to the requested bbox without a tiepoint', async () => {
    const grid = await fetchDemGrid({ request }, respond(tiff({}), 'image/tiff'), signal);
    expect(grid).toMatchObject({ x0: -9_900_000, y0: 4_800_020, dx: 10, dy: 10 });
    expect(Array.from(grid.values)).toEqual(expected);
  });

  it('reports a JSON error sent with status 200', async () => {
    const body = JSON.stringify({ error: { code: 400, message: 'Invalid size.', details: ['Too wide.'] } });
    await expect(fetchDemGrid({ request }, respond(body, 'application/json'), signal)).rejects.toThrow(
      'returned application/json instead of a TIFF: Invalid size. Too wide.',
    );
  });

  it('reports a failed status', async () => {
    await expect(fetchDemGrid({ request }, respond('<html>', 'text/html', 503), signal)).rejects.toThrow(
      'failed with HTTP 503.',
    );
  });

  it('does not fetch when already aborted', async () => {
    const fetchFn = vi.fn(respond(tiff({}), 'image/tiff'));
    await expect(fetchDemGrid({ request }, fetchFn, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('rejects when aborted during the request', async () => {
    const controller = new AbortController();
    const fetchFn: RemoteFetch = async () => {
      controller.abort();
      return new Response(tiff({}), { headers: { 'content-type': 'image/tiff' } });
    };
    await expect(fetchDemGrid({ request }, fetchFn, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('rejects a plan outside coverage', async () => {
    await expect(fetchDemGrid({ request: null }, respond('', 'image/tiff'), signal)).rejects.toThrow('outside');
  });
});
