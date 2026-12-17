import { describe, expect, it } from 'vitest';
import type { TileData, TileLevel } from '../geo/geotiff';
import { TileMosaic } from './tileMosaic';
import type { TilePlan } from './tilePlan';

// An 8 × 8 gray image in 4 × 4 tiles, and its 4 × 4 overview in one tile.
const levels: TileLevel[] = [
  { width: 8, height: 8, tileWidth: 4, tileHeight: 4, transform: { x0: 0, a: 1, b: 0, y0: 8, d: 0, e: -1 } },
  { width: 4, height: 4, tileWidth: 4, tileHeight: 4, transform: { x0: 0, a: 2, b: 0, y0: 8, d: 0, e: -2 } },
];
const flat = (v: number): TileData => ({ width: 4, height: 4, data: new Uint8Array(16).fill(v) });
const overview: TileData = { width: 4, height: 4, data: Uint8Array.from({ length: 16 }, (_, k) => 100 + k) };
const plan = (tx0: number, tx1: number, ty0: number, ty1: number): TilePlan => ({ level: 0, tx0, tx1, ty0, ty1, order: [] });

/** Gray value and alpha at mosaic pixel (x, y), from its top-left. */
const at = (m: TileMosaic, x: number, y: number) => {
  const o = ((m.texture.height - 2 - y) * m.texture.width + x + 1) * 4;
  return [m.texture.rgba[o], m.texture.rgba[o + 3]];
};

describe('TileMosaic', () => {
  it('shows a coarser level until a slot’s own tile is in', () => {
    const cache = new Map<string, TileData>([['1/0/0', overview]]);
    const lookup = (l: number, x: number, y: number) => cache.get(`${l}/${x}/${y}`);
    const m = new TileMosaic(levels, 1, null, plan(0, 1, 0, 1));
    expect([m.texture.width, m.texture.height]).toEqual([10, 10]);
    expect(m.fillAll(lookup)).toBe(true);
    // Pixel (5, 6) of the full image is overview pixel (2, 3).
    expect(at(m, 5, 6)).toEqual([100 + 3 * 4 + 2, 255]);
    expect(m.complete(1, 1)).toBe(false);
    cache.set('0/1/1', flat(40));
    expect(m.fill(1, 1, lookup)).toBe(true);
    expect(at(m, 5, 6)).toEqual([40, 255]);
    expect(m.complete(1, 1)).toBe(true);
    // Nothing finer to show: no change.
    expect(m.fill(1, 1, lookup)).toBe(false);
    // The border stays clear.
    expect(m.texture.rgba[3]).toBe(0);
  });

  it('covers only its plan’s tiles, placed where they lie', () => {
    const m = new TileMosaic(levels, 1, null, plan(1, 1, 0, 0));
    expect(m.geometry).toEqual({ width: 4, height: 4, transform: { x0: 4, a: 1, b: 0, y0: 8, d: 0, e: -1 } });
    m.fill(1, 0, (l, x, y) => (l === 0 && x === 1 && y === 0 ? flat(20) : undefined));
    expect(at(m, 0, 0)).toEqual([20, 255]);
  });

  it('samples a coarser level whose size is not a power of two apart', () => {
    // 16 pixels over 6: the slot's last pixel, 5, samples coarse pixel 2, in the second coarse tile.
    const odd: TileLevel[] = [
      { width: 16, height: 1, tileWidth: 6, tileHeight: 1, transform: { x0: 0, a: 1, b: 0, y0: 1, d: 0, e: -1 } },
      { width: 6, height: 1, tileWidth: 2, tileHeight: 1, transform: { x0: 0, a: 16 / 6, b: 0, y0: 1, d: 0, e: -1 } },
    ];
    const coarse = (x: number): TileData => ({ width: 2, height: 1, data: Uint8Array.of(10 * x, 10 * x + 5) });
    const m = new TileMosaic(odd, 1, null, { level: 0, tx0: 0, tx1: 0, ty0: 0, ty1: 0, order: [] });
    // Only the first coarse tile: not enough for the slot.
    expect(m.fill(0, 0, (l, x) => (l === 1 && x === 0 ? coarse(0) : undefined))).toBe(false);
    expect(m.fill(0, 0, (l, x) => (l === 1 && x <= 1 ? coarse(x) : undefined))).toBe(true);
    expect(at(m, 5, 0)).toEqual([10, 255]);
  });

  it('leaves nodata pixels and unloaded slots clear', () => {
    const m = new TileMosaic(levels, 1, 7, plan(0, 1, 0, 0));
    m.fillAll((l, x) => (l === 0 && x === 0 ? flat(7) : undefined));
    expect(at(m, 1, 1)[1]).toBe(0);
    expect(at(m, 5, 1)[1]).toBe(0);
  });
});
