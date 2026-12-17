import { describe, expect, it } from 'vitest';
import { writeRgbCog, writeRgbGeoTiff } from '../../scripts/lib/tiff.ts';
import type { Fetch } from '../data/dataset';
import { blobResponse } from '../data/range';
import { openGeoTiff } from './geotiff';

const W = 600;
const H = 500;
const rgb = new Uint8Array(W * H * 3);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) rgb.set([x % 256, y % 256, (x + y) % 256], (y * W + x) * 3);
}
const image = { width: W, height: H, rgb, resolution: 0.001, west: -88.5, north: 39.5 };

/** Serves `bytes` with ranges, counting the bytes sent. */
function served(bytes: Uint8Array) {
  const blob = new Blob([bytes.slice().buffer]);
  const log = { requests: 0, bytes: 0 };
  const fetchFn: Fetch = async (_url, init) => {
    const res = blobResponse(blob, init?.headers?.range ?? init?.headers?.Range);
    log.requests++;
    const m = res.headers.get('Content-Range')?.match(/(\d+)-(\d+)/);
    log.bytes += m ? Number(m[2]) - Number(m[1]) + 1 : blob.size;
    return res;
  };
  return { fetchFn, log, size: blob.size };
}

describe('openGeoTiff', () => {
  it('opens a COG as levels and tiles, reading only what it needs', async () => {
    const { fetchFn, log, size } = served(writeRgbCog(image, 128));
    const opened = await openGeoTiff('x.tif', fetchFn);
    if (opened.kind !== 'tiled') throw new Error('not tiled');
    const { tiles } = opened;
    expect(tiles.crs).toEqual({ epsg: 4326 });
    expect(tiles.bands).toBe(3);
    expect(tiles.levels.map((l) => [l.width, l.height])).toEqual([[600, 500], [300, 250], [150, 125], [75, 63]]);
    expect(tiles.levels[0].transform).toEqual({ x0: -88.5, a: 0.001, b: 0, y0: 39.5, d: 0, e: -0.001 });
    expect(tiles.levels[1].transform.a).toBeCloseTo(0.002, 12);
    expect(tiles.levels[3].transform.e).toBeCloseTo((-0.001 * 500) / 63, 12);

    const t = await tiles.tile(0, 4, 3);
    // Tile (4, 3) starts at pixel (512, 384) and is cropped at the image's edge.
    expect([t.width, t.height]).toEqual([88, 116]);
    expect([...t.data.slice(0, 3)]).toEqual([512 % 256, 384 % 256, (512 + 384) % 256]);
    const last = (t.height * t.width - 1) * 3;
    expect([...t.data.slice(last, last + 3)]).toEqual([599 % 256, 499 % 256, (599 + 499) % 256]);

    const coarse = await tiles.tile(3, 0, 0);
    expect([coarse.width, coarse.height]).toEqual([75, 63]);
    // Headers and two tiles, not the file.
    expect(log.bytes).toBeLessThan(size / 2);
    await expect(tiles.tile(0, 5, 0)).rejects.toThrow('no tile');
  });

  it('reads an image in strips whole', async () => {
    const { fetchFn } = served(writeRgbGeoTiff(image));
    const opened = await openGeoTiff('x.tif', fetchFn);
    if (opened.kind !== 'whole') throw new Error('not whole');
    expect([opened.raster.width, opened.raster.height, opened.raster.bands.length]).toEqual([600, 500, 3]);
    expect(opened.raster.bands[2][W + 1]).toBe(2);
  });
});
