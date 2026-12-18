import { describe, expect, it } from 'vitest';
import { sampleGrid, type RegularGrid } from '@data-exp-lab/formats';
import type { GeoRaster } from '@data-exp-lab/geo';
import { drapeImage, rasterTexture, rasterValueRange, rasterValues, sampleValues } from './imageDrape.ts';

const identity = (): void => {};

/** A 2 × 2 pixel image over x 0–2, y 0–2 (north up), in the scene's CRS. */
const raster = (bands: number[][], nodata: number | null = null): GeoRaster => ({
  width: 2,
  height: 2,
  bands: bands.map((b) => Float32Array.from(b)),
  nodata,
  transform: { x0: 0, a: 1, b: 0, y0: 2, d: 0, e: -1 },
  crs: {},
});

const grid = (nx: number, ny: number, values: number[], d = 1): RegularGrid => ({ nx, ny, xmin: 0, ymin: 0, dx: d, dy: d, values: Float32Array.from(values) });

const pixel = (t: { width: number; rgba: Uint8Array }, x: number, yFromBottom: number) => [...t.rgba.slice((yFromBottom * t.width + x) * 4, (yFromBottom * t.width + x) * 4 + 4)];

describe('rasterTexture', () => {
  it('puts RGB in a transparent border, bottom row first', () => {
    const t = rasterTexture(raster([[10, 20, 30, 40], [1, 2, 3, 4], [5, 6, 7, 8]]));
    expect([t.width, t.height]).toEqual([4, 4]);
    // The top-left pixel is in the row below the top border.
    expect(pixel(t, 1, 2)).toEqual([10, 1, 5, 255]);
    expect(pixel(t, 2, 1)).toEqual([40, 4, 8, 255]);
    for (const [x, y] of [[0, 0], [3, 3], [0, 2], [2, 3]]) expect(pixel(t, x, y)[3]).toBe(0);
  });

  it('shows one band as gray, stretched when outside 0–255, and leaves empty pixels clear', () => {
    const t = rasterTexture(raster([[0, 512, NaN, 1020]]));
    expect(pixel(t, 1, 2)).toEqual([0, 0, 0, 255]);
    expect(pixel(t, 2, 2)).toEqual([128, 128, 128, 255]);
    expect(pixel(t, 1, 1)[3]).toBe(0);
    expect(pixel(t, 2, 1)).toEqual([255, 255, 255, 255]);
    expect(pixel(rasterTexture(raster([[7, 9, 9, 9]], 7)), 1, 2)[3]).toBe(0);
  });

  it('refuses an image larger than one texture', () => {
    expect(() => rasterTexture(raster([[0, 0, 0, 0]]), 3)).toThrow('one texture');
  });
});

describe('drapeImage', () => {
  it('maps each node to its place in the bordered texture', () => {
    const g = grid(3, 3, Array(9).fill(10));
    const m = drapeImage(g, raster([[0, 0, 0, 0]]), identity, { minCells: 1 });
    expect(m.polys.length / 4).toBe(8);
    const at = (x: number, y: number) => {
      for (let q = 0; q < m.points.length / 3; q++) {
        if (m.points[3 * q] === x && m.points[3 * q + 1] === y) return [m.tcoords[2 * q], m.tcoords[2 * q + 1]];
      }
      throw new Error('no such point');
    };
    // (0, 0) is the bottom-left corner of the image: one border pixel in on a 4-pixel texture.
    expect(at(0, 0)).toEqual([0.25, 0.25]);
    expect(at(2, 2)).toEqual([0.75, 0.75]);
    expect(at(1, 1)).toEqual([0.5, 0.5]);
  });

  it('subdivides a coarse target, on the surface as drawn', () => {
    // A tilted 2 × 2 plane: z = x + 2y over 0–2.
    const g = grid(2, 2, [0, 2, 4, 6], 2);
    const m = drapeImage(g, raster([[0, 0, 0, 0]]), identity, { minCells: 8, origin: [0, 0, 1] });
    expect(m.points.length / 3).toBe(81);
    expect(m.polys.length / 4).toBe(128);
    for (let q = 0; q < m.points.length / 3; q++) {
      const [x, y, z] = [m.points[3 * q], m.points[3 * q + 1], m.points[3 * q + 2]];
      expect(z + 1).toBeCloseTo(sampleGrid(g, x, y)!.z, 5);
    }
  });

  it('covers only the cells around the image', () => {
    const g = grid(11, 11, Array(121).fill(0));
    const m = drapeImage(g, raster([[0, 0, 0, 0]]), identity, { minCells: 1 });
    // Nodes 0–3 fall on the image or its one-pixel border; one cell around them: x and y 0–4.
    let xmax = 0;
    for (let q = 0; q < m.points.length / 3; q++) xmax = Math.max(xmax, m.points[3 * q], m.points[3 * q + 1]);
    expect(xmax).toBe(4);
  });

  it('leaves out the cells the surface leaves out, but keeps their shared edges', () => {
    const values = Array(9).fill(5);
    values[8] = NaN;
    const m = drapeImage(grid(3, 3, values), raster([[0, 0, 0, 0]]), identity, { minCells: 4 });
    // 4 cells, each 2 × 2 sub-cells of 2 triangles; the cell at the empty node is gone.
    expect(m.polys.length / 4).toBe(24);
    for (const z of m.points) expect(Number.isFinite(z)).toBe(true);
  });

  it('returns nothing when the image is off the target', () => {
    const far = { ...raster([[0, 0, 0, 0]]), transform: { x0: 100, a: 1, b: 0, y0: 102, d: 0, e: -1 } };
    expect(drapeImage(grid(3, 3, Array(9).fill(0)), far, identity).polys.length).toBe(0);
  });

  it('places an image in another CRS by taking nodes into it', () => {
    // The image's CRS is the scene shifted by +10 in x: its pixels sit at scene x -10 to -8.
    const shifted = (xs: Float64Array) => xs.forEach((x, k) => (xs[k] = x + 10));
    const g = { ...grid(5, 3, Array(15).fill(0)), xmin: -12 };
    const m = drapeImage(g, raster([[0, 0, 0, 0]]), shifted, { minCells: 1 });
    for (let q = 0; q < m.points.length / 3; q++) {
      if (m.points[3 * q] === -10 && m.points[3 * q + 1] === 0) expect(m.tcoords[2 * q]).toBe(0.25);
    }
    expect(m.polys.length).toBeGreaterThan(0);
  });
});

describe('drapeImage on a coarse target', () => {
  it('finds an image that lies inside one cell', () => {
    // The flat plane is one cell, 0–100; the image covers x and y 0–2.
    const m = drapeImage(grid(2, 2, [7, 7, 7, 7], 100), raster([[0, 0, 0, 0]]), identity);
    expect(m.polys.length).toBeGreaterThan(0);
    let xmax = 0;
    for (let q = 0; q < m.points.length / 3; q++) xmax = Math.max(xmax, m.points[3 * q]);
    expect(xmax).toBeLessThan(10);
  });
});

describe('drapeImage on one large cell', () => {
  // The flat plane: one cell, 0–100 000 both ways. A 20 × 10 pixel image of 100-unit pixels near its middle.
  const plane: RegularGrid = { nx: 2, ny: 2, xmin: 0, ymin: 0, dx: 100_000, dy: 100_000, values: new Float32Array(4) };
  const small = { width: 20, height: 10, transform: { x0: 50_000, a: 100, b: 0, y0: 51_000, d: 0, e: -100 } };

  it('builds nodes only around the image', () => {
    const mesh = drapeImage(plane, small, identity);
    for (let q = 0; q < mesh.points.length; q += 3) {
      expect(mesh.points[q]).toBeGreaterThan(45_000);
      expect(mesh.points[q]).toBeLessThan(57_000);
    }
  });

  it('fits about a node per pixel, within the node budget', () => {
    const fit = drapeImage(plane, small, identity, { fitPixels: true });
    expect(fit.points.length / 3).toBeGreaterThanOrEqual(21 * 11);
    // 2000 × 1000 pixels of 10 units: 20 000 across, many first-pass steps, so little of the budget goes on the margin.
    const capped = drapeImage(plane, { width: 2000, height: 1000, transform: { x0: 40_000, a: 10, b: 0, y0: 60_000, d: 0, e: -10 } }, identity, { fitPixels: true, maxNodes: 10_000 });
    expect(capped.points.length / 3).toBeLessThanOrEqual(10_000);
    expect(capped.points.length / 3).toBeGreaterThan(5_000);
  });
});

describe('image values', () => {
  const r = (bands: Float32Array[], nodata: number | null = null) => ({
    width: 2,
    height: 2,
    bands,
    nodata,
    transform: { x0: 0, a: 1, b: 0, y0: 2, d: 0, e: -1 },
    crs: {},
  });

  it('takes the first band, empty where nodata, NaN or alpha 0', () => {
    expect([...rasterValues(r([Float32Array.of(1, -9, 3, 4)], -9))]).toEqual([1, NaN, 3, 4]);
    expect([...rasterValues(r([Float32Array.of(1, 2, 3, 4), Float32Array.of(255, 255, 0, 255)]))]).toEqual([1, 2, NaN, 4]);
    expect(rasterValueRange(r([Float32Array.of(5, NaN, -2, 4)]))).toEqual([-2, 5]);
    expect(rasterValueRange(r([Float32Array.of(NaN, NaN, NaN, NaN)]))).toBeNull();
  });

  it('samples bilinearly between pixel centres, and the nearest pixel next to an empty one', () => {
    // A 2 × 2 image in a 4 × 4 bordered texture: (u, v) for pixel position (col, row) from the top-left.
    const tc = (col: number, row: number) => [(col + 1) / 4, 1 - (row + 1) / 4];
    const values = Float32Array.of(0, 10, 20, 30);
    const out = sampleValues(Float32Array.from([...tc(0.5, 0.5), ...tc(1, 0.5), ...tc(1, 1), ...tc(1.5, 1.5), ...tc(3, 1)]), 2, 2, values);
    expect([...out.slice(0, 4)]).toEqual([0, 5, 15, 30]);
    expect(out[4]).toBeNaN();
    const gappy = Float32Array.of(0, NaN, 20, 30);
    expect(sampleValues(Float32Array.from([...tc(1.4, 1.4), ...tc(0.6, 0.6)]), 2, 2, gappy)[0]).toBe(30);
    expect(sampleValues(Float32Array.from(tc(1.2, 0.8)), 2, 2, gappy)[0]).toBeNaN();
  });
});
