import type vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper';
import { describe, expect, it } from 'vitest';
import type { GeoRaster } from '../geo/raster';
import { ImageLayer } from './imageLayer';

const target = {
  id: 't',
  label: 'T',
  grid: { nx: 2, ny: 2, xmin: 0, ymin: 0, dx: 10, dy: 10, values: new Float32Array([1, 2, 3, 4]) },
};

const raster: GeoRaster = {
  width: 2,
  height: 2,
  bands: [new Float32Array([255, 0, 0, 255])],
  nodata: null,
  transform: { x0: 2, a: 3, b: 0, y0: 8, d: 0, e: -3 },
  crs: {},
};

describe('ImageLayer', () => {
  it('drapes its image once it has one and a target, and again on a new target', () => {
    const layer = new ImageLayer('photo', [0, 0, 0]);
    layer.setDrapeTarget(target);
    expect(layer.triangleCount).toBe(0);
    layer.setImage(raster, () => {});
    expect(layer.triangleCount).toBeGreaterThan(0);
    layer.setDrapeTarget(null);
    expect(layer.triangleCount).toBe(0);
    layer.dispose();
  });

  it('refuses an image larger than one texture', () => {
    const layer = new ImageLayer('photo', [0, 0, 0]);
    const big = { ...raster, width: 5000, height: 1, bands: [0, 1, 2].map(() => new Float32Array(5000)) };
    expect(() => layer.setImage(big, () => {})).toThrow('one texture');
    layer.dispose();
  });

  it('draws one band by value, a node per pixel or so, and colours it by a table', () => {
    const layer = new ImageLayer('anomaly', [0, 0, 0]);
    layer.setDrapeTarget(target);
    const values = { ...raster, width: 4, height: 4, bands: [Float32Array.from({ length: 16 }, (_, k) => (k === 5 ? NaN : k))], transform: { x0: 2, a: 1.5, b: 0, y0: 8, d: 0, e: -1.5 } };
    layer.setImage(values, () => {});
    expect(layer.byValue).toBe(true);
    const mapper = layer.actors[0].getMapper() as vtkMapper;
    const scalars = mapper.getInputData().getPointData().getScalars();
    expect(scalars.getNumberOfTuples()).toBeGreaterThanOrEqual(16);
    expect(layer.actors[0].getTextures()).toHaveLength(0);
    layer.setColoring('Viridis (matplotlib)', [2, 9]);
    expect(mapper.getLookupTable()?.getMappingRange()).toEqual([2, 9]);
    // A colour image goes back to a texture.
    layer.setImage({ ...raster, bands: [0, 1, 2].map(() => new Float32Array(4)) }, () => {});
    expect(layer.byValue).toBe(false);
    expect(mapper.getInputData().getPointData().getScalars()).toBeFalsy();
    expect(layer.actors[0].getTextures()).toHaveLength(1);
    layer.dispose();
  });
});
