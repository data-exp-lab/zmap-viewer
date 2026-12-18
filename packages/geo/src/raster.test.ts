import { describe, expect, it } from 'vitest';
import { crsToPixel, isNorthUp, pixelCenter, rasterCorners, rasterToGrid, type GeoRaster } from './raster.ts';

const northUp = { x0: 1000, a: 10, b: 0, y0: 5000, d: 0, e: -20 };

describe('geo-registered rasters', () => {
  it('maps pixels to CRS coordinates and back', () => {
    expect(pixelCenter(northUp, 0, 0)).toEqual([1005, 4990]);
    expect(crsToPixel(northUp, 1005, 4990)).toEqual([0.5, 0.5]);
    const rotated = { x0: 0, a: 3, b: 1, y0: 0, d: 1, e: -3 };
    const [x, y] = pixelCenter(rotated, 4, 7);
    const [c, r] = crsToPixel(rotated, x, y);
    expect(c).toBeCloseTo(4.5);
    expect(r).toBeCloseTo(7.5);
    expect(isNorthUp(northUp)).toBe(true);
    expect(isNorthUp(rotated)).toBe(false);
  });

  it('gives the outer corners', () => {
    expect(rasterCorners({ width: 3, height: 2, transform: northUp })).toEqual([
      [1000, 5000],
      [1030, 5000],
      [1030, 4960],
      [1000, 4960],
    ]);
  });

  it('turns a north-up band into a grid with row 0 at ymin, nodata empty', () => {
    // Top row first, as in a GeoTIFF.
    const r: GeoRaster = { width: 3, height: 2, bands: [Float32Array.of(1, 2, 3, 4, -9999, 6)], nodata: -9999, transform: northUp, crs: { epsg: 3435 } };
    const g = rasterToGrid(r);
    expect([g.nx, g.ny, g.xmin, g.ymin, g.dx, g.dy]).toEqual([3, 2, 1005, 4970, 10, 20]);
    expect(Array.from(g.values)).toEqual([4, NaN, 6, 1, 2, 3]);
    expect(() => rasterToGrid({ ...r, transform: { ...northUp, b: 1 } })).toThrow(/resampling/);
  });
});
