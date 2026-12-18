import { describe, expect, it } from 'vitest';
import {
  parseGeoJson,
  linesFeature,
  readGeoJson,
  selectionFromGeoJson,
  selectionToGeoJson,
} from './geojson.ts';

/** Scene units are thousandths of a degree; lon/lat outside [-10, 10] cannot be mapped. */
const transform = {
  sceneToLonLatBatch(xs: Float64Array, ys: Float64Array) {
    for (let k = 0; k < xs.length; k++) [xs[k], ys[k]] = Math.abs(xs[k]) > 10_000 ? [NaN, NaN] : [xs[k] / 1000, ys[k] / 1000];
  },
  lonLatToSceneBatch(xs: Float64Array, ys: Float64Array) {
    for (let k = 0; k < xs.length; k++) [xs[k], ys[k]] = [xs[k] * 1000, ys[k] * 1000];
  },
};

describe('readGeoJson', () => {
  it('collects lines, polygons and points from features and collections', () => {
    const shapes = readGeoJson({
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: { name: 'ignored' }, geometry: { type: 'LineString', coordinates: [[0, 0, 5], [1, 1]] } },
        { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [0, 1]]] } },
        { type: 'Feature', geometry: null },
        { type: 'Feature', geometry: { type: 'GeometryCollection', geometries: [{ type: 'MultiPoint', coordinates: [[2, 3]] }] } },
      ],
    });
    expect(shapes.lines).toEqual([[[0, 0], [1, 1]], [[0, 0], [1, 0], [0, 1], [0, 0]]]);
    expect(shapes.polygons).toEqual([[[[0, 0], [1, 0], [0, 1], [0, 0]]]]);
    expect(shapes.points).toEqual([[2, 3]]);
  });

  it('rejects malformed or oversized input', () => {
    expect(() => readGeoJson(null)).toThrow(/object/);
    expect(() => readGeoJson({ type: 'Point', coordinates: [200, 0] })).toThrow(/range/);
    expect(() => readGeoJson({ type: 'Point', coordinates: ['0', 0] })).toThrow(/range/);
    expect(() => readGeoJson({ type: 'LineString', coordinates: [[0, 0]] })).toThrow(/2 positions/);
    expect(() => readGeoJson({ type: 'Circle', coordinates: [0, 0] })).toThrow(/unknown geometry/);
    expect(() => readGeoJson({ type: 'MultiPoint', coordinates: [[0, 0], [1, 1], [2, 2]] }, 2)).toThrow(/vertices/);
    let deep: unknown = { type: 'Point', coordinates: [0, 0] };
    for (let k = 0; k < 20; k++) deep = { type: 'GeometryCollection', geometries: [deep] };
    expect(() => readGeoJson(deep)).toThrow(/nested/);
    expect(() => parseGeoJson('{')).toThrow();
  });
});

describe('export', () => {
  it('writes lon/lat with z in metres and says what z is', () => {
    const f = linesFeature([[[1000, 2000, 100], [1500, 2500, 200]]], transform, { layer: 'a' });
    expect(f.geometry.coordinates).toEqual([[[1, 2, 30.48], [1.5, 2.5, 60.96]]]);
    expect(f.properties).toMatchObject({ layer: 'a', z_unit: 'm' });
    expect(linesFeature([[[0, 0], [1, 1]]], transform).properties).toEqual({});
  });

  it('splits lines where the transform fails', () => {
    const f = linesFeature([[[0, 0], [1, 0], [99_000, 0], [2, 0], [3, 0]]], transform);
    expect(f.geometry.coordinates).toHaveLength(2);
  });

  it('round-trips selections', () => {
    const box = selectionToGeoJson({ kind: 'box', xmin: 0, ymin: 0, xmax: 1000, ymax: 500 }, transform);
    expect(box.geometry.type).toBe('Polygon');
    const back = selectionFromGeoJson(readGeoJson(box), transform);
    expect(back?.kind).toBe('polygon');
    if (back?.kind === 'polygon') {
      expect(back.ring).toHaveLength(64);
      expect(back.ring[16]).toEqual([1000, 0]);
    }
    const point = selectionToGeoJson({ kind: 'point', x: 1000, y: 2000 }, transform);
    expect(selectionFromGeoJson(readGeoJson(point), transform)).toEqual({ kind: 'point', x: 1000, y: 2000 });
    expect(selectionFromGeoJson(readGeoJson({ type: 'LineString', coordinates: [[0, 0], [1, 1]] }), transform)).toBeNull();
  });
});
