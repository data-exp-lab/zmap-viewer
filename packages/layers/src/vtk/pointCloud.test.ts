import { describe, expect, it } from 'vitest';
import type { Vec3 } from '@data-exp-lab/core';
import type { PointCloudData } from '../points.ts';
import { PointCloudLayer } from './pointCloud.ts';

function cloud(n: number, z0: number, origin: Vec3): PointCloudData {
  const positions = new Float32Array(3 * n);
  const elevations = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    positions.set([i, 2 * i, i], 3 * i);
    elevations[i] = z0 + i;
  }
  return { positions, origin, elevations };
}

function state(layer: PointCloudLayer) {
  const polyData = layer.actors[0].getMapper()!.getInputData();
  return {
    points: polyData.getPoints().getNumberOfPoints(),
    verts: polyData.getVerts().getNumberOfCells(),
    scalars: polyData.getPointData().getScalars().getNumberOfTuples(),
  };
}

describe('PointCloudLayer', () => {
  it('replaces data on setData and empties on clear', () => {
    const layer = new PointCloudLayer('dem', 'DEM');
    expect(state(layer)).toEqual({ points: 0, verts: 0, scalars: 0 });
    expect(layer.elevationRange).toBeNull();

    layer.setData(cloud(101, 500, [10, 20, 30]));
    expect(state(layer)).toEqual({ points: 101, verts: 101, scalars: 101 });
    expect(layer.elevationRange).toEqual([502, 598]);
    expect(layer.lut.getMappingRange()).toEqual([502, 598]);
    expect(layer.dataBounds).toEqual([0, 100, 0, 200, 0, 100]);

    layer.setData(cloud(11, 0, [1, 2, 3]));
    expect(state(layer)).toEqual({ points: 11, verts: 11, scalars: 11 });
    expect(layer.elevationRange![0]).toBeCloseTo(0.2);
    expect(layer.elevationRange![1]).toBeCloseTo(9.8);
    expect(layer.origin).toEqual([1, 2, 3]);
    expect(layer.dataBounds).toEqual([0, 10, 0, 20, 0, 10]);

    layer.clear();
    expect(state(layer)).toEqual({ points: 0, verts: 0, scalars: 0 });
    expect(layer.elevationRange).toBeNull();
    expect(layer.dataBounds[0]).toBe(Infinity);
    layer.dispose();
  });

  it('takes the top without stray spikes, apart from the bounds', () => {
    const layer = new PointCloudLayer('dem', 'DEM');
    expect(layer.top).toBeNull();
    const data = cloud(10001, 0, [0, 0, 0]);
    data.elevations.fill(100);
    data.positions[3 * 5000 + 2] = 1e6;
    data.elevations[5000] = 1e6;
    layer.setData(data);
    expect(layer.top).toBe(100);
    expect(layer.dataBounds[5]).toBe(1e6);
    layer.clear();
    expect(layer.top).toBeNull();
    layer.dispose();
  });

  it('keeps the vertical scale across setData', () => {
    const layer = new PointCloudLayer('dem', 'DEM');
    layer.setZScale(10);
    layer.setData(cloud(2, 0, [1, 2, 3]));
    expect(layer.actors[0].getScale()).toEqual([1, 1, 10]);
    expect(layer.actors[0].getPosition()).toEqual([1, 2, 30]);
    layer.dispose();
  });

  it('widens the color scale for flat data', () => {
    const layer = new PointCloudLayer('dem', 'DEM');
    layer.setData({
      positions: new Float32Array(6),
      origin: [0, 0, 0],
      elevations: new Float32Array([7, 7]),
    });
    expect(layer.elevationRange).toEqual([7, 7]);
    expect(layer.lut.getMappingRange()).toEqual([7, 8]);
    layer.dispose();
  });

  it('maps colors over a shared range until it is cleared, across setData', () => {
    const layer = new PointCloudLayer('dem', 'DEM');
    layer.setData(cloud(101, 0, [0, 0, 0]));
    layer.setColorRange([-50, 500]);
    expect(layer.colorRange).toEqual([-50, 500]);
    const mapped = (): number[] => layer.lut.getMappingRange().map((v) => Number(v.toFixed(6)));
    expect(mapped()).toEqual([-50, 500]);
    layer.setData(cloud(101, 10, [0, 0, 0]));
    expect(mapped()).toEqual([-50, 500]);
    layer.setColorRange(null);
    expect(layer.colorRange).toEqual([12, 108]);
    expect(mapped()).toEqual([12, 108]);
    layer.dispose();
  });

  it('keeps the mapping range when the colormap changes', () => {
    const layer = new PointCloudLayer('dem', 'DEM');
    layer.setData(cloud(101, 0, [0, 0, 0]));
    const low = [0, 0, 0];
    layer.lut.getColor(2, low);
    layer.setColormap('Grayscale');
    expect(layer.lut.getMappingRange().map((v) => Number(v.toFixed(6)))).toEqual([2, 98]);
    const gray = [0, 0, 0];
    layer.lut.getColor(2, gray);
    expect(gray).not.toEqual(low);
    expect(gray[0]).toBeCloseTo(gray[1], 6);
    layer.dispose();
  });

  it('rejects mismatched array lengths', () => {
    const layer = new PointCloudLayer('dem', 'DEM');
    expect(() =>
      layer.setData({
        positions: new Float32Array(3),
        origin: [0, 0, 0],
        elevations: new Float32Array(2),
      }),
    ).toThrow(/3 position values for 2/);
    layer.dispose();
  });

  it('colors by a numeric channel over its own or a set range, and by categories, across setData', () => {
    const layer = new PointCloudLayer('samples', 'Samples');
    const data = cloud(101, 0, [0, 0, 0]);
    const grade = Float64Array.from({ length: 101 }, (_, i) => i * 10);
    const lith = { name: 'lith', type: 'category' as const, codes: Int32Array.from({ length: 101 }, (_, i) => (i === 0 ? -1 : i % 2)), categories: ['Shale', 'Sand'] };
    layer.setData({ ...data, channels: [{ name: 'grade', type: 'number', values: grade }, lith] });
    const scalars = () => layer.actors[0].getMapper()!.getInputData().getPointData().getScalars();

    layer.setColorBy('grade');
    expect(layer.coloredBy?.name).toBe('grade');
    expect(layer.colorRange).toEqual([20, 980]);
    expect(scalars().getName()).toBe('grade');
    layer.setColorBy('grade', [0, 100]);
    expect(layer.lut.getMappingRange().map((v) => Number(v.toFixed(6)))).toEqual([0, 100]);

    layer.setColorBy('lith');
    expect(layer.colorRange).toBeNull();
    expect(scalars().getNumberOfComponents()).toBe(3);
    expect(Array.from(scalars().getData().slice(0, 3))).toEqual([128, 128, 128]);

    layer.setColorBy('missing');
    expect(layer.coloredBy).toBeNull();
    expect(scalars().getName()).toBe('elevation');

    layer.setColorBy('grade');
    layer.setData(cloud(11, 0, [0, 0, 0]));
    expect(layer.coloredBy).toBeNull();
    expect(() => layer.setData({ ...data, channels: [{ name: 'short', type: 'number', values: new Float64Array(3) }] })).toThrow(/short has 3 values/);
    layer.dispose();
  });
});
