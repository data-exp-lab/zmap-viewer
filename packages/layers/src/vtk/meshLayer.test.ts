import { describe, expect, it } from 'vitest';
import type { TriangleMesh } from '@data-exp-lab/formats';
import type { Vec3 } from '@data-exp-lab/core';
import { categoryColors, MISSING_COLOR } from '../categories.ts';
import { hexToRgb } from '../color.ts';
import { meshColoring, type MeshFeature } from '../meshes.ts';
import { HIGHLIGHT_COLOR, MeshLayer } from './meshLayer.ts';

/** One triangle at a state-plane origin, `dz` feet above it at its third corner. */
const triangle = (origin: Vec3, dz = 0): TriangleMesh => ({
  origin,
  positions: Float32Array.of(0, 0, 0, 100, 0, 0, 0, 100, dz),
  indices: Uint32Array.of(0, 1, 2),
});
const feature = (row: number, origin: Vec3, dz = 0): MeshFeature => ({ row, mesh: triangle(origin, dz) });
const close = (a: readonly number[] | null, b: readonly number[]) => {
  expect(a).not.toBeNull();
  a!.forEach((v, k) => expect(v).toBeCloseTo(b[k], 5));
};

describe('MeshLayer', () => {
  it('adds, replaces and removes features, reporting its actors', () => {
    const events: [number, number][] = [];
    const layer = new MeshLayer('m', 'Faults', { onActorsChanged: (added, removed) => events.push([added.length, removed.length]) });
    layer.setFeature(feature(0, [1_200_000, 3_400_000, 500]));
    layer.setFeature(feature(4, [1_200_500, 3_400_000, 400], 50));
    expect(layer.rows).toEqual([0, 4]);
    expect(layer.actors).toHaveLength(2);
    expect(layer.triangles).toBe(2);
    expect(layer.dataBounds).toEqual([1_200_000, 1_200_600, 3_400_000, 3_400_100, 400, 500]);

    const first = layer.actors[0];
    layer.setFeature(feature(0, [1_200_000, 3_400_000, 600]));
    expect(layer.actors).not.toContain(first);
    expect(layer.zRange).toEqual([400, 600]);

    layer.removeFeature(4);
    layer.removeFeature(4);
    expect(layer.rows).toEqual([0]);
    layer.setFeatures([feature(1, [0, 0, 0]), feature(2, [0, 0, 0])]);
    expect(layer.rows).toEqual([1, 2]);
    expect(events).toEqual([[1, 0], [1, 0], [1, 1], [0, 1], [0, 1], [1, 0], [1, 0]]);

    layer.dispose();
    expect(events.at(-1)).toEqual([0, 2]);
    expect(layer.actors).toHaveLength(0);
  });

  it('places each actor at its origin and keeps that under exaggeration', () => {
    const layer = new MeshLayer('m', 'Body');
    layer.setZScale(10);
    layer.setFeature(feature(0, [1_200_000, 3_400_000, -300]));
    const actor = layer.actors[0];
    expect(actor.getScale()).toEqual([1, 1, 10]);
    expect(actor.getPosition()).toEqual([1_200_000, 3_400_000, -3000]);
    const data = actor.getMapper()!.getInputData();
    expect(Array.from(data.getPoints().getData())).toEqual([0, 0, 0, 100, 0, 0, 0, 100, 0]);
    expect(data.getPointData().getNormals().getNumberOfTuples()).toBe(3);
    layer.setZScale(2);
    expect(actor.getPosition()).toEqual([1_200_000, 3_400_000, -600]);
    expect(layer.cellTriangle(actor, 0)).toEqual([
      [1_200_000, 3_400_000, -300],
      [1_200_100, 3_400_000, -300],
      [1_200_000, 3_400_100, -300],
    ]);
    expect(layer.cellTriangle({}, 0)).toBeNull();
    expect(layer.rowOf(actor)).toBe(0);
    layer.dispose();
  });

  it('colors each feature in every mode', () => {
    const layer = new MeshLayer('m', 'Units');
    layer.setFeatures([feature(0, [0, 0, 0], 10), feature(1, [0, 0, 100], 10), feature(2, [0, 0, 0])]);
    const table = {
      rows: 3,
      columns: [
        { name: 'age', type: 'number' as const, values: Float64Array.of(0, 100, NaN) },
        { name: 'unit', type: 'category' as const, codes: Int32Array.of(0, 1, -1), categories: ['B', 'A'] },
      ],
    };
    const base = { color: '#ff0000', colorMode: 'color' as const, property: null, colormap: 'Grayscale' as const, range: null };

    layer.setColoring(meshColoring(base, table, layer.zRange));
    for (const row of [0, 1, 2]) close(layer.featureRgb(row), [1, 0, 0]);
    expect(layer.colorRange).toBeNull();

    layer.setColoring(meshColoring({ ...base, colorMode: 'elevation' }, table, layer.zRange));
    expect(layer.featureRgb(0)).toBeNull();
    expect(layer.colorRange).toEqual([0, 110]);
    expect(layer.lut.getMappingRange()).toEqual([0, 110]);
    const scalars = layer.actors[1].getMapper()!.getInputData().getPointData().getScalars();
    expect(Array.from(scalars.getData())).toEqual([100, 100, 110]);

    layer.setColoring(meshColoring({ ...base, colorMode: 'property', property: 'age', range: [0, 100] }, table, layer.zRange));
    close(layer.featureRgb(0), [0, 0, 0]);
    close(layer.featureRgb(1), [1, 1, 1]);
    close(layer.featureRgb(2), hexToRgb(MISSING_COLOR));

    layer.setColoring(meshColoring({ ...base, colorMode: 'property', property: 'unit' }, table, layer.zRange));
    const colors = categoryColors(['B', 'A']);
    close(layer.featureRgb(0), hexToRgb(colors.get('B')!));
    close(layer.featureRgb(1), hexToRgb(colors.get('A')!));
    close(layer.featureRgb(2), hexToRgb(MISSING_COLOR));

    // New features take the coloring in force.
    layer.setFeature(feature(3, [0, 0, 0]));
    close(layer.featureRgb(3), hexToRgb(MISSING_COLOR));
    layer.dispose();
  });

  it('carries visibility and opacity to features added later', () => {
    const layer = new MeshLayer('m', 'Faults');
    layer.setVisible(false);
    layer.setOpacity(0.5);
    layer.setFeature(feature(0, [0, 0, 0]));
    expect(layer.actors[0].getVisibility()).toBe(false);
    expect(layer.actors[0].getProperty().getOpacity()).toBe(0.5);
    layer.setVisible(true);
    expect(layer.actors[0].getVisibility()).toBe(true);
    layer.dispose();
  });
});

describe('MeshLayer filtering, detail and highlighting', () => {
  const visibility = (layer: MeshLayer) => layer.actors.map((a) => a.getVisibility());

  it('hides what the filter rejects, including features added later', () => {
    const layer = new MeshLayer('m', 'Faults');
    layer.setFeature(feature(0, [0, 0, 0]));
    layer.setFeature(feature(1, [1000, 0, 0]));
    layer.setFilter((row) => row !== 1);
    layer.setFeature(feature(2, [0, 0, 0]));
    layer.setFeature(feature(3, [0, 0, 0]));
    expect(visibility(layer)).toEqual([true, false, true, true]);
    expect(layer.shownCount).toBe(3);
    // Hidden, not removed.
    expect(layer.dataBounds[1]).toBe(1100);
    layer.setVisible(false);
    expect(visibility(layer)).toEqual([false, false, false, false]);
    layer.setVisible(true);
    layer.setFilter(null);
    expect(visibility(layer)).toEqual([true, true, true, true]);
    layer.dispose();
  });

  it('draws a mesh in place of the feature’s own and goes back', () => {
    const events: [number, number][] = [];
    const layer = new MeshLayer('m', 'Faults', { onActorsChanged: (added, removed) => events.push([added.length, removed.length]) });
    layer.setFeature(feature(0, [0, 0, 10]));
    const own = layer.actors[0];
    layer.setDetail(0, triangle([0, 0, 900], 5));
    expect(layer.actors).toHaveLength(1);
    expect(layer.actors[0]).not.toBe(own);
    expect(layer.zRange).toEqual([10, 10]);
    expect(layer.cellTriangle(layer.actors[0], 0)![0][2]).toBe(900);
    // Settings changed in the meantime reach the feature's own.
    layer.setOpacity(0.5);
    layer.setDetail(0, triangle([0, 0, 800]));
    layer.setDetail(0, null);
    expect(layer.actors).toEqual([own]);
    expect(own.getProperty().getOpacity()).toBe(0.5);
    expect(events).toEqual([[1, 0], [1, 1], [1, 1], [1, 1]]);
    layer.setDetail(0, triangle([0, 0, 900]));
    layer.removeFeature(0);
    expect(layer.actors).toHaveLength(0);
    layer.dispose();
  });

  it('marks one feature in its own color', () => {
    const layer = new MeshLayer('m', 'Faults');
    layer.setFeature(feature(0, [0, 0, 0]));
    layer.setFeature(feature(1, [0, 0, 0]));
    layer.setColoring({ kind: 'color', color: '#112233' });
    layer.setHighlight(1);
    close(layer.featureRgb(1), hexToRgb(HIGHLIGHT_COLOR));
    close(layer.featureRgb(0), hexToRgb('#112233'));
    layer.setHighlight(null);
    close(layer.featureRgb(1), hexToRgb('#112233'));
    layer.dispose();
  });
});
