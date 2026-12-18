import { contoursToGeoJson, drapedPolylines, FEET_TO_METERS, linesFeature, parseGeoJson } from '@data-exp-lab/geo';
import { describe, expect, it } from 'vitest';
import { contourGrid } from '../analysis/contours';
import { drapeLines, projectLines } from '../scene/boundaries/drape';

/** Scene units are thousandths of a degree; lon/lat outside [-10, 10] cannot be mapped. */
const transform = {
  sceneToLonLatBatch(xs: Float64Array, ys: Float64Array) {
    for (let k = 0; k < xs.length; k++) [xs[k], ys[k]] = Math.abs(xs[k]) > 10_000 ? [NaN, NaN] : [xs[k] / 1000, ys[k] / 1000];
  },
  lonLatToSceneBatch(xs: Float64Array, ys: Float64Array) {
    for (let k = 0; k < xs.length; k++) [xs[k], ys[k]] = [xs[k] * 1000, ys[k] * 1000];
  },
};

describe('contours as GeoJSON', () => {
  it('writes contours one feature per level, with the elevation', () => {
    const values = new Float32Array(12).map((_, k) => (k % 4) * 10);
    const fc = contoursToGeoJson(contourGrid({ nx: 4, ny: 3, xmin: 0, ymin: 0, dx: 100, dy: 100, values }, [5, 15, 99]), transform);
    expect(fc.features.map((f) => f.properties?.elevation_ft)).toEqual([5, 15]);
    expect(fc.features[0].properties?.elevation_m).toBeCloseTo(5 * FEET_TO_METERS);
    expect(fc.features[0].geometry.coordinates[0][0][0]).toBeCloseTo(0.05);
  });

});

describe('import, drape, export', () => {
  it('follows the surface it is draped on', () => {
    // A tilted plane z = x / 10 (feet) from x = 0 to 4000.
    const nx = 5;
    const values = new Float32Array(nx * nx).map((_, k) => ((k % nx) * 1000) / 10);
    const g = { nx, ny: nx, xmin: 0, ymin: 0, dx: 1000, dy: 1000, values };
    const shapes = parseGeoJson(JSON.stringify({ type: 'LineString', coordinates: [[0.5, 2], [3.5, 2]] }));
    const draped = drapeLines(projectLines(shapes.lines, transform), g);
    const out = linesFeature(drapedPolylines(draped), transform);
    const line = out.geometry.coordinates[0];
    expect(line.length).toBeGreaterThan(2);
    for (const [lon, , z] of line) expect(z).toBeCloseTo(lon * 100 * FEET_TO_METERS, 2);
  });
});
