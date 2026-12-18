import { describe, expect, it } from 'vitest';
import { sampleGrid } from '@data-exp-lab/formats';
import type { GeoRaster } from '@data-exp-lab/geo';
import { rasterHeightField } from './heightField.ts';

/** A 4 × 4 pixel image over x 10–14, y 20–24 (north up), in the scene's CRS; values rise eastward. */
const raster = (nodata: number | null = null, values?: number[]): GeoRaster => ({
  width: 4,
  height: 4,
  bands: [Float32Array.from(values ?? Array.from({ length: 16 }, (_, p) => (p % 4) * 10))],
  nodata,
  transform: { x0: 10, a: 1, b: 0, y0: 24, d: 0, e: -1 },
  crs: {},
});
const identity = (): void => {};
const extent = { xmin: 0, ymin: 0, xmax: 64, ymax: 64 };

describe('rasterHeightField', () => {
  it('covers the image, about a node per pixel, with value × scale + offset', () => {
    const g = rasterHeightField(raster(), identity, extent, { scale: 2, offset: 100 })!;
    expect(g.xmin).toBeLessThanOrEqual(10);
    expect(g.xmin + (g.nx - 1) * g.dx).toBeGreaterThanOrEqual(14);
    expect(g.ymin).toBeLessThanOrEqual(20);
    expect(g.nx).toBeGreaterThanOrEqual(5);
    expect(g.nx).toBeLessThan(40);
    // Pixel centres at x 10.5 … 13.5 hold 0 … 30, linear between them: 5 at x 11, 15 at 12, 25 at 13.
    expect(sampleGrid(g, 11, 22)!.z).toBeCloseTo(110, 0);
    expect(sampleGrid(g, 12, 22)!.z).toBeCloseTo(130, 0);
    expect(sampleGrid(g, 13, 22)!.z).toBeCloseTo(150, 0);
    // Off the image there is nothing.
    expect(Number.isNaN(g.values[0])).toBe(true);
  });

  it('leaves empty pixels empty, and is null for an image outside the extent', () => {
    const g = rasterHeightField(raster(-9, Array(16).fill(-9)), identity, extent, { scale: 1, offset: 0 })!;
    expect([...g.values].every(Number.isNaN)).toBe(true);
    expect(rasterHeightField(raster(), identity, { xmin: 100, ymin: 100, xmax: 200, ymax: 200 }, { scale: 1, offset: 0 })).toBeNull();
  });

  it('keeps within maxNodes', () => {
    const big: GeoRaster = { ...raster(), width: 400, height: 400, bands: [new Float32Array(160_000)], transform: { x0: 0, a: 0.16, b: 0, y0: 64, d: 0, e: -0.16 } };
    const g = rasterHeightField(big, identity, extent, { scale: 1, offset: 0, maxNodes: 10_000 })!;
    expect(g.nx * g.ny).toBeLessThanOrEqual(10_000);
    expect(g.nx).toBeGreaterThan(50);
  });
});
