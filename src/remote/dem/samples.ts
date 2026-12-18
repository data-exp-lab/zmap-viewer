/** Ground elevations at points from the DEM service's `getSamples` operation: one request per batch of points. */
import type { RemoteFetch } from '@data-exp-lab/remote';
import { DEM_SERVICE_URL } from './plan';

/** Points per request: `getSamples` takes the points in the query, which servers cap in length. */
export const DEM_SAMPLE_BATCH = 200;

interface SamplesResponse {
  samples?: { locationId?: number; value?: string }[];
  error?: { message?: string };
}

/**
 * Elevations in feet at EPSG:3857 points (`xs[k]`, `ys[k]`); NaN where the DEM has no value.
 * Batches go one after another, so hundreds of holes make a handful of requests.
 */
export async function demElevations(xs: ArrayLike<number>, ys: ArrayLike<number>, fetchFn: RemoteFetch, signal?: AbortSignal): Promise<Float64Array> {
  const out = new Float64Array(xs.length).fill(NaN);
  for (let start = 0; start < xs.length; start += DEM_SAMPLE_BATCH) {
    const end = Math.min(xs.length, start + DEM_SAMPLE_BATCH);
    const points: [number, number][] = [];
    for (let k = start; k < end; k++) points.push([Math.round(xs[k] * 100) / 100, Math.round(ys[k] * 100) / 100]);
    const params = new URLSearchParams({
      geometry: JSON.stringify({ points, spatialReference: { wkid: 3857 } }),
      geometryType: 'esriGeometryMultipoint',
      returnFirstValueOnly: 'true',
      interpolation: 'RSP_BilinearInterpolation',
      f: 'json',
    });
    const response = await fetchFn(`${DEM_SERVICE_URL}/getSamples?${params}`, { signal });
    if (!response.ok) throw new Error(`The DEM elevation request failed with HTTP ${response.status}.`);
    const body = (await response.json()) as SamplesResponse;
    if (body.error) throw new Error(`The DEM elevation request failed: ${body.error.message ?? 'unknown error'}`);
    for (const s of body.samples ?? []) {
      const k = s.locationId;
      const v = Number(s.value);
      // The service reports no data as 'NoData' or a non-positive value, as the DEM images do.
      if (typeof k === 'number' && k >= 0 && k < end - start && Number.isFinite(v) && v > 0) out[start + k] = v;
    }
  }
  return out;
}
