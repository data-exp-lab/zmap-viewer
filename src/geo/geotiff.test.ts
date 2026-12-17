import { writeArrayBuffer } from 'geotiff';
import { describe, expect, it } from 'vitest';
import { makeSyntheticImage } from '../../scripts/lib/synthetic.ts';
import { readGeoTiff } from './geotiff';
import { crsToPixel, sceneToRasterCrs } from './raster';

describe('readGeoTiff', () => {
  it('reads bands, the geotransform and the EPSG code', async () => {
    const data = writeArrayBuffer(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), {
      width: 2,
      height: 2,
      BitsPerSample: [8, 8, 8],
      PhotometricInterpretation: 2,
      ModelPixelScale: [0.5, 0.25, 0],
      ModelTiepoint: [0, 0, 0, -88, 40, 0],
      GTModelTypeGeoKey: 2,
      GeographicTypeGeoKey: 4326,
    });
    const r = await readGeoTiff(data);
    expect([r.width, r.height]).toEqual([2, 2]);
    expect(r.bands.map((b) => [...b])).toEqual([[1, 4, 7, 10], [2, 5, 8, 11], [3, 6, 9, 12]]);
    expect(r.transform).toEqual({ x0: -88, a: 0.5, b: 0, y0: 40, d: 0, e: -0.25 });
    expect(r.crs).toEqual({ epsg: 4326 });
  });

  it('refuses an image too large to show whole before reading its pixels', async () => {
    const data = writeArrayBuffer(new Uint8Array(30), { width: 10, height: 3, ModelPixelScale: [1, 1, 0], ModelTiepoint: [0, 0, 0, 0, 3, 0] });
    await expect(readGeoTiff(data, { maxPixels: 29 })).rejects.toThrow('needs tiles and overviews');
  });

  it('reads the synthetic image where it was drawn', async () => {
    const r = await readGeoTiff(makeSyntheticImage([-88.5, 39.0, -88.1, 39.5], [-88.4, 39.15]).slice().buffer);
    expect([r.width, r.height]).toEqual([400, 500]);
    expect(r.crs.epsg).toBe(4326);
    // Top-left magenta, top-right yellow.
    expect(r.bands.map((b) => b[0])).toEqual([230, 0, 230]);
    expect(r.bands.map((b) => b[r.width - 1])).toEqual([240, 220, 0]);
    // The graticule line at 39.3° N.
    const [col, row] = crsToPixel(r.transform, -88.25, 39.3).map(Math.floor);
    expect(r.bands.map((b) => b[row * r.width + col])).toEqual([255, 255, 255]);
  });
});

describe('sceneToRasterCrs', () => {
  const transform = {
    sceneToLonLatBatch: (xs: Float64Array, ys: Float64Array) => xs.forEach((_, k) => ((xs[k] += 1), (ys[k] += 2))),
    fromSceneBatch: (xs: Float64Array) => xs.forEach((_, k) => (xs[k] *= 10)),
    definition: { prjText: 'PROJCS["Scene"]' },
  };
  const run = (f: (xs: Float64Array, ys: Float64Array) => void) => {
    const xs = Float64Array.of(1);
    const ys = Float64Array.of(1);
    f(xs, ys);
    return [xs[0], ys[0]];
  };

  it('maps to lon/lat, Web Mercator, or leaves the scene CRS as it is', () => {
    expect(run(sceneToRasterCrs({ epsg: 4326 }, transform))).toEqual([2, 3]);
    expect(run(sceneToRasterCrs({ epsg: 3857 }, transform))).toEqual([10, 1]);
    expect(run(sceneToRasterCrs({ wkt: "PROJCS['Scene']" }, transform))).toEqual([1, 1]);
  });

  it('refuses other CRSs', () => {
    expect(() => sceneToRasterCrs({ epsg: 26916 }, transform)).toThrow('(EPSG:26916) is not supported');
    expect(() => sceneToRasterCrs({}, transform)).toThrow('no CRS');
  });
});
