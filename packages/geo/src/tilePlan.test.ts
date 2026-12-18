import { describe, expect, it } from 'vitest';
import type { TileLevel } from './geotiff.ts';
import { planTiles } from './tilePlan.ts';

/** A 4096 × 4096 image of 1-unit pixels over x 0–4096, y 0–4096 (north up), in the scene's CRS, with 256-pixel tiles. */
const levels: TileLevel[] = [0, 1, 2, 3, 4].map((k) => {
  const size = 4096 >> k;
  return { width: size, height: size, tileWidth: 256, tileHeight: 256, transform: { x0: 0, a: 2 ** k, b: 0, y0: 4096, d: 0, e: -(2 ** k) } };
});
const identity = (): void => {};
const view = (x0: number, y0: number, size: number, metersPerPixel: number) => ({
  polygon: [[x0, y0], [x0 + size, y0], [x0 + size, y0 + size], [x0, y0 + size]] as [number, number][],
  center: [x0 + size / 2, y0 + size / 2] as [number, number],
  groundMetersPerPixel: metersPerPixel,
  missesGround: false,
});
const plan = (fp: ReturnType<typeof view>, opts = {}) => planTiles({ levels, toRaster: identity, footprint: fp, linearUnitMeters: 1, ...opts });

describe('planTiles', () => {
  it('takes the coarsest level at least as sharp as the screen', () => {
    // 1 scene unit per screen pixel: the finest level; 4 per pixel: level 2.
    expect(plan(view(1000, 1000, 500, 1))?.level).toBe(0);
    expect(plan(view(1000, 1000, 2000, 4))?.level).toBe(2);
    // Zoomed in past the finest: still the finest.
    expect(plan(view(1000, 1000, 100, 0.25))?.level).toBe(0);
  });

  it('lists the tiles under the view, the center first', () => {
    // Scene y 1000–1500 is image rows 2596–3096: tiles 10–12; x 1000–1500 is tiles 3–5.
    const p = plan(view(1000, 1000, 500, 1))!;
    expect([p.tx0, p.tx1, p.ty0, p.ty1]).toEqual([3, 5, 10, 12]);
    expect(p.order).toHaveLength(9);
    expect(p.order[0]).toEqual([4, 11]);
  });

  it('goes coarser when the tiles would not fit the budget', () => {
    // The whole image at 1 unit per pixel: 256 tiles at level 0, 64 at level 1, 16 at level 2.
    expect(plan(view(0, 0, 4096, 1), { maxTiles: 64, maxTexture: 1 << 16 })?.level).toBe(1);
    expect(plan(view(0, 0, 4096, 1), { maxTiles: 64, maxTexture: 2048 })?.level).toBe(2);
  });

  it('plans nothing off the image or without ground', () => {
    expect(plan(view(5000, 5000, 100, 1))).toBeNull();
    expect(plan({ ...view(0, 0, 100, 1), missesGround: true })).toBeNull();
  });

  it('follows the mapping into the image CRS', () => {
    // The image's CRS is the scene shifted by +2048 in x.
    const shifted = (xs: Float64Array) => xs.forEach((x, k) => (xs[k] = x + 2048));
    const p = planTiles({ levels, toRaster: shifted, footprint: view(0, 1000, 500, 1), linearUnitMeters: 1 })!;
    expect([p.tx0, p.tx1]).toEqual([8, 9]);
  });
});
