import { writeArrayBuffer } from 'geotiff';
import { describe, expect, it, vi } from 'vitest';
import { SYNTHETIC_PRJ } from '../../../scripts/lib/synthetic';
import { createSceneTransform } from '../../geo/crs';
import type { Footprint } from '../../scene/footprint';
import type { RemoteContext, RemoteFetch } from '../types';
import { demSource } from './source';

describe('demSource', () => {
  it('plans live, since planning makes no requests', () => {
    expect(demSource.livePlanning).toBe(true);
  });

  it('plans a view and fetches it as points', async () => {
    const transform = await createSceneTransform(SYNTHETIC_PRJ);
    const fetchFn = vi.fn<RemoteFetch>(async () => {
      const data = writeArrayBuffer(new Float32Array([500, 0, 502, 503]), {
        width: 2,
        height: 2,
        ProjectedCSTypeGeoKey: 3857,
      });
      return new Response(data, { headers: { 'content-type': 'image/tiff' } });
    });
    const ctx: RemoteContext = { transform, origin: [0, 0, 0], fetch: fetchFn };
    const signal = new AbortController().signal;
    const corners: Footprint['corners'] = [
      [-100, -100],
      [100, -100],
      [100, 100],
      [-100, 100],
    ];
    const footprint: Footprint = {
      corners,
      polygon: corners,
      bbox: [-100, 100, -100, 100],
      center: [0, 0],
      groundMetersPerPixel: 1,
      clipped: false,
      missesGround: false,
    };

    const plan = await demSource.plan(footprint, demSource.defaultSettings, ctx, signal);
    expect(plan.overBudget).toBe(false);
    const result = await demSource.fetch(plan, ctx, signal, () => {});
    if (result.kind !== 'points') throw new Error('expected points');
    const data = result.points;
    expect(fetchFn).toHaveBeenCalledOnce();
    expect(Array.from(data.elevations)).toEqual([500, 502, 503]);
    expect(data.positions).toHaveLength(9);
    for (let k = 0; k < data.positions.length; k += 3) {
      expect(Math.abs(data.positions[k])).toBeLessThan(150);
      expect(Math.abs(data.positions[k + 1])).toBeLessThan(150);
    }
  });
});
