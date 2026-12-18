import { describe, expect, it } from 'vitest';
import { buildElevationLut } from './colorMap.ts';
import { elevationTCoords, fillColorTexels } from './colorTexture.ts';

describe('elevationTCoords', () => {
  it('puts zmin and zmax on the first and last texel centers', () => {
    const tc = elevationTCoords([100, 150, 200], 100, 200, 4);
    expect(Array.from(tc)).toEqual([0.125, 0.5, 0.5, 0.5, 0.875, 0.5]);
  });

  it('clamps out-of-range values and copes with a flat surface', () => {
    expect(Array.from(elevationTCoords([0, 300], 100, 200, 4))).toEqual([0.125, 0.5, 0.875, 0.5]);
    expect(Array.from(elevationTCoords([5, 5], 5, 5, 4))).toEqual([0.125, 0.5, 0.125, 0.5]);
  });
});

describe('fillColorTexels', () => {
  const toBytes = (rgb: number[]) => rgb.map((c) => Math.floor(c * 255 + 0.5));

  it('samples the lookup table like mapping each elevation would', () => {
    const lut = buildElevationLut(-1000, 500, 'Viridis (matplotlib)');
    const texels = new Uint8Array(5 * 3);
    // The surface covers part of the color range; texel i stands for -800 + 100 i.
    fillColorTexels(texels, lut, [0, 0, 0], -800, -400);
    const rgb = [0, 0, 0];
    for (let i = 0; i < 5; i++) {
      lut.getColor(-800 + 100 * i, rgb);
      expect(Array.from(texels.subarray(3 * i, 3 * i + 3))).toEqual(toBytes(rgb));
    }
  });

  it('fills a flat surface with the color of its one elevation', () => {
    const lut = buildElevationLut(0, 10);
    const texels = new Uint8Array(3 * 3);
    fillColorTexels(texels, lut, [0, 0, 0], 4, 4);
    const rgb = [0, 0, 0];
    lut.getColor(4, rgb);
    expect(Array.from(texels)).toEqual([...toBytes(rgb), ...toBytes(rgb), ...toBytes(rgb)]);
  });

  it('fills every texel with the unit color without a lookup table', () => {
    const texels = new Uint8Array(2 * 3);
    fillColorTexels(texels, null, [1, 0.5, 0], 0, 10);
    expect(Array.from(texels)).toEqual([255, 128, 0, 255, 128, 0]);
  });
});
