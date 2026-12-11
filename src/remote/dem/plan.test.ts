import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeSynthetic, SYNTHETIC_PRJ } from '../../../scripts/lib/synthetic.ts';
import { createSceneTransform } from '../../geo/crs';
import { POINT_MEMORY_BYTES } from '../types';
import type { Footprint } from '../../scene/footprint';
import { DEM_EXTENT, DEM_SERVICE_URL, demFetchArea, planDem, type Bbox, type DemSettings } from './plan';

/** Scene units are EPSG:3857 meters; the latitude is fixed, so 60° doubles ground sizes. */
function transformAt(latitude: number) {
  return {
    fromScene: (x: number, y: number): [number, number] => [x, y],
    sceneToLonLat: (): [number, number] => [-89, latitude],
  };
}

function footprint([xmin, ymin, xmax, ymax]: Bbox, groundMetersPerPixel: number): Footprint {
  const corners: Footprint['corners'] = [
    [xmin, ymin],
    [xmax, ymin],
    [xmax, ymax],
    [xmin, ymax],
  ];
  return {
    corners,
    polygon: corners,
    bbox: [xmin, xmax, ymin, ymax],
    center: [(xmin + xmax) / 2, (ymin + ymax) / 2],
    groundMetersPerPixel,
    clipped: false,
    missesGround: false,
  };
}

const X = -9_900_000;
const Y = 4_800_000;
const settings: DemSettings = { budgetPixels: 1_000_000, resolutionFactor: 1 };

describe('planDem', () => {
  it('converts the ground pixel size to 3857 units at the latitude', () => {
    const plan = planDem(footprint([X, Y, X + 4000, Y + 2000], 5), transformAt(60), settings);
    expect(plan.request).toMatchObject({ bbox: [X, Y, X + 4000, Y + 2000], width: 400, height: 200 });
    expect(plan.estimate).toEqual({ points: 80_000, bytes: 320_000, memoryBytes: 80_000 * POINT_MEMORY_BYTES, requests: 1 });
    expect(plan.budget).toBe(settings.budgetPixels);
    expect(plan.contentText).toBe('400 × 200 DEM pixels at 5 m');
    expect(plan.summary).toBe('400 × 200 DEM pixels, 5 m on the ground');
  });

  it('applies the resolution factor and stops at the native pixel', () => {
    const coarse = planDem(footprint([X, Y, X + 4000, Y + 2000], 5), transformAt(60), {
      ...settings,
      resolutionFactor: 2,
    });
    expect(coarse.request).toMatchObject({ width: 200, height: 100 });
    const fine = planDem(footprint([X, Y, X + 304.8, Y + 152.4], 0.001), transformAt(60), settings);
    expect(fine.request).toMatchObject({ width: 1000, height: 500 });
  });

  it('keeps the aspect when clamping to the server maximum', () => {
    const wide = planDem(footprint([X, Y, X + 60_000, Y + 6000], 0.5), transformAt(60), settings);
    expect(wide.request).toMatchObject({ width: 15000, height: 1500 });
    const tall = planDem(footprint([X, Y, X + 8200, Y + 41_000], 0.5), transformAt(60), settings);
    expect(tall.request).toMatchObject({ width: 820, height: 4100 });
  });

  it('flags plans over the budget', () => {
    const view = footprint([X, Y, X + 1000, Y + 1000], 1);
    expect(planDem(view, transformAt(0), { ...settings, budgetPixels: 1_000_000 }).overBudget).toBe(false);
    expect(planDem(view, transformAt(0), { ...settings, budgetPixels: 999_999 }).overBudget).toBe(true);
  });

  it('builds the exportImage URL', () => {
    const plan = planDem(footprint([X, Y, X + 4000, Y + 2000], 5), transformAt(60), settings);
    const url = new URL(plan.request!.url);
    expect(`${url.origin}${url.pathname}`).toBe(`${DEM_SERVICE_URL}/exportImage`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      bbox: `${X},${Y},${X + 4000},${Y + 2000}`,
      bboxSR: '3857',
      imageSR: '3857',
      size: '400,200',
      format: 'tiff',
      pixelType: 'F32',
      interpolation: 'RSP_BilinearInterpolation',
      f: 'image',
    });
  });

  it('clips to the service extent', () => {
    const [west, south] = DEM_EXTENT;
    const plan = planDem(footprint([west - 1000, south - 1000, west + 1000, south + 500], 1), transformAt(0), settings);
    expect(plan.request).toMatchObject({ bbox: [west, south, west + 1000, south + 500], width: 1000, height: 500 });
  });

  it('plans nothing outside the extent, and says on which side the view is', () => {
    const views: [Bbox, string][] = [
      [[0, 0, 1000, 1000], 'south-east'],
      [[DEM_EXTENT[2], Y, DEM_EXTENT[2] + 1000, Y + 1000], 'east'],
      [[X, DEM_EXTENT[1] - 2000, X + 1000, DEM_EXTENT[1] - 1000], 'south'],
    ];
    for (const [bbox, direction] of views) {
      const plan = planDem(footprint(bbox, 1), transformAt(40), settings);
      expect(plan.request).toBeNull();
      expect(plan.estimate).toMatchObject({ points: 0, note: 'outside coverage' });
      expect(plan.overBudget).toBe(false);
      expect(plan.summary).toBe(`The view is ${direction} of the DEM's coverage.`);
    }
  });

  it('says when the view cannot be transformed', () => {
    const plan = planDem(footprint([NaN, NaN, NaN, NaN], 1), transformAt(40), settings);
    expect(plan.request).toBeNull();
    expect(plan.estimate).toMatchObject({ points: 0, note: 'could not transform view' });
  });

  it('plans nothing when the view misses the ground or the dataset', () => {
    const sky = planDem({ ...footprint([X, Y, X + 1, Y + 1], NaN), polygon: [], missesGround: true }, transformAt(40), settings);
    expect(sky.request).toBeNull();
    expect(sky.estimate).toMatchObject({ points: 0, note: 'view misses the ground' });
    const away = planDem({ ...footprint([X, Y, X + 1, Y + 1], 1), polygon: [] }, transformAt(40), settings);
    expect(away.estimate).toMatchObject({ points: 0, note: 'outside data area' });
    expect(away.summary).toBe('The view is outside the area of the dataset.');
  });

  it('requests only the bounds of the clipped polygon', () => {
    const fp = footprint([X, Y, X + 4000, Y + 4000], 10);
    const polygon: Footprint['polygon'] = [
      [X, Y],
      [X + 1000, Y],
      [X + 1000, Y + 2000],
      [X, Y + 2000],
    ];
    const plan = planDem({ ...fp, polygon }, transformAt(0), settings);
    expect(plan.request!.bbox).toEqual([X, Y, X + 1000, Y + 2000]);
  });

  it('takes a footprint in scene coordinates', async () => {
    const transform = await createSceneTransform(SYNTHETIC_PRJ);
    const [x, y] = transform.lonLatToScene(-88.2, 40.1);
    const plan = planDem(footprint([x - 1000, y - 1000, x + 1000, y + 1000], 1), transform, settings);
    // 2000 US ft is about 610 m of ground.
    expect(plan.request!.width).toBeGreaterThan(600);
    expect(plan.request!.width).toBeLessThan(630);
  });
});

describe('the default synthetic grid', () => {
  it('lies inside the coverage of the DEM', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zmap-viewer-dem-'));
    try {
      const grid = Object.values(makeSynthetic(dir).grids)[0];
      const xmax = grid.xmin + (grid.nx - 1) * grid.dx;
      const ymax = grid.ymin + (grid.ny - 1) * grid.dy;
      const transform = await createSceneTransform(SYNTHETIC_PRJ);
      const [west, south, east, north] = DEM_EXTENT;
      for (const [x, y] of [
        [grid.xmin, grid.ymin],
        [xmax, grid.ymin],
        [xmax, ymax],
        [grid.xmin, ymax],
      ]) {
        const [mx, my] = transform.fromScene(x, y);
        expect(mx).toBeGreaterThan(west);
        expect(mx).toBeLessThan(east);
        expect(my).toBeGreaterThan(south);
        expect(my).toBeLessThan(north);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('demFetchArea', () => {
  const transform = { fromScene: transformAt(40).fromScene };

  it('returns the footprint bbox without clipping it to the DEM extent', () => {
    expect(demFetchArea(footprint([X, Y, X + 4000, Y + 2000], 5), transform)).toEqual([X, Y, X + 4000, Y + 2000]);
    const partly: Bbox = [DEM_EXTENT[0] - 5000, Y, DEM_EXTENT[0] + 1000, Y + 2000];
    expect(demFetchArea(footprint(partly, 5), transform)).toEqual(partly);
    expect(demFetchArea(footprint([0, 0, 1000, 1000], 5), transform)).toEqual([0, 0, 1000, 1000]);
  });

  it('bounds a non-rectangular polygon', () => {
    const polygon = [[X, Y], [X + 8, Y + 2], [X + 3, Y + 9]] as Footprint['polygon'];
    expect(demFetchArea({ ...footprint([X, Y, X + 10, Y + 10], 1), polygon }, transform)).toEqual([X, Y, X + 8, Y + 9]);
  });

  it('is null when the view misses the ground, the polygon is empty or it does not transform', () => {
    const fp = footprint([X, Y, X + 10, Y + 10], 1);
    expect(demFetchArea({ ...fp, missesGround: true }, transform)).toBeNull();
    expect(demFetchArea({ ...fp, polygon: [] }, transform)).toBeNull();
    expect(demFetchArea(fp, { fromScene: () => [NaN, NaN] })).toBeNull();
  });
});
