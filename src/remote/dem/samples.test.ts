import { describe, expect, it } from 'vitest';
import { DEM_SAMPLE_BATCH, demElevations } from './samples';

describe('demElevations', () => {
  it('asks for the points in batches and reads each value back by location id', async () => {
    const urls: URL[] = [];
    const fetchFn = async (url: string): Promise<Response> => {
      const u = new URL(url);
      urls.push(u);
      const { points } = JSON.parse(u.searchParams.get('geometry')!) as { points: number[][] };
      const samples = points.map((p, k) => ({ locationId: k, value: k === 1 ? 'NoData' : String(p[0] / 10) })).reverse();
      return new Response(JSON.stringify({ samples }), { headers: { 'content-type': 'application/json' } });
    };
    const n = DEM_SAMPLE_BATCH + 3;
    const xs = Float64Array.from({ length: n }, (_, k) => (k + 1) * 10);
    const ys = new Float64Array(n);
    const z = await demElevations(xs, ys, fetchFn);
    expect(urls).toHaveLength(2);
    expect(urls[0].pathname.endsWith('/getSamples')).toBe(true);
    expect(urls[0].searchParams.get('geometryType')).toBe('esriGeometryMultipoint');
    expect(z[0]).toBe(1);
    expect(z[1]).toBeNaN();
    expect(z[DEM_SAMPLE_BATCH + 2]).toBe(DEM_SAMPLE_BATCH + 3);
    expect(z[DEM_SAMPLE_BATCH + 1]).toBeNaN();
  });

  it('reports a service error', async () => {
    const fetchFn = async (): Promise<Response> => new Response(JSON.stringify({ error: { message: 'Invalid geometry' } }));
    await expect(demElevations([1], [2], fetchFn)).rejects.toThrow('Invalid geometry');
  });
});
