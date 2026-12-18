import proj4 from 'proj4';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { SYNTHETIC_PRJ } from '../../scripts/lib/synthetic.ts';
import { computeFootprint, createSceneTransform, DEFAULT_GROUND_FT, type FootprintCamera as CameraState, type SceneTransform } from '@data-exp-lab/geo';
import type { Box } from '@data-exp-lab/core';
import type { Vec3 } from '@data-exp-lab/core';
import { DEM_MAX_HEIGHT, DEM_MAX_WIDTH, planDem } from './dem/plan';
import { EptCache, type Bounds3 } from './ept/ept';
import type { EptProject } from './ept/index';
import { DEFAULT_EPT_SETTINGS, planEpt } from './ept/plan';
import type { RemoteFetch } from './types';

/** As in `ZmapScene.vue`. */
const VE = 25;
const VIEWPORT = { width: 1200, height: 800 };
const VIEW_ANGLE = 30;

let transform: SceneTransform;

beforeAll(async () => {
  transform = await createSceneTransform(SYNTHETIC_PRJ);
});

/** The default synthetic grid: 80 x 95 nodes at 3000 ft around scene (0, 0), z from -13,600 to 1,530 ft. */
const HX = (79 * 3000) / 2;
const HY = (94 * 3000) / 2;
const DOMAIN: Box = [-HX, HX, -HY, HY];
const GRID_BOUNDS: Bounds3 = [-HX, HX, -HY, HY, -13_600 * VE, 1_530 * VE];

/** As `viewFootprint` in `ZmapScene.vue`. */
function footprint(camera: CameraState) {
  return computeFootprint({
    camera,
    viewport: VIEWPORT,
    verticalExaggeration: VE,
    maxDistance: 2 * Math.hypot(2 * HX, 2 * HY),
    linearUnitMeters: transform.linearUnitMeters,
    domain: DOMAIN,
  });
}

/** What `resetCamera` in `ZmapScene.vue` and vtk.js's `renderer.resetCamera(bounds)` give. */
function resetView(bounds: Bounds3): CameraState {
  const [xmin, xmax, ymin, ymax, zmin, zmax] = bounds;
  const focalPoint: Vec3 = [(xmin + xmax) / 2, (ymin + ymax) / 2, (zmin + zmax) / 2];
  const radius = Math.hypot(xmax - xmin, ymax - ymin, zmax - zmin) / 2;
  const distance = radius / Math.sin((VIEW_ANGLE * Math.PI) / 360);
  const direction = [1, -1, 0.8].map((v) => v / Math.hypot(1, -1, 0.8));
  return {
    position: focalPoint.map((v, i) => v + direction[i] * distance) as Vec3,
    focalPoint,
    viewUp: [0, 0, 1],
    viewAngle: VIEW_ANGLE,
    parallelProjection: false,
    parallelScale: 1,
  };
}

/** Looks north at the grid centre (scene 0, 0), 45 degrees down, from `km` away. */
function nearView(km: number): CameraState {
  const planeZ = DEFAULT_GROUND_FT * VE;
  const d = (km * 1000) / transform.linearUnitMeters / Math.SQRT2;
  return {
    position: [0, -d, planeZ + d],
    focalPoint: [0, 0, planeZ],
    viewUp: [0, 0, 1],
    viewAngle: VIEW_ANGLE,
    parallelProjection: false,
    parallelScale: 1,
  };
}

describe('from camera to plan on the synthetic grid', () => {
  it('plans a coarse DEM request over the whole grid from the reset view', () => {
    const fp = footprint(resetView(GRID_BOUNDS));
    expect(fp.missesGround).toBe(false);
    const plan = planDem(fp, transform);
    const [xmin, ymin, xmax, ymax] = plan.request!.bbox;
    for (const [x, y] of [
      [-HX, -HY],
      [HX, -HY],
      [HX, HY],
      [-HX, HY],
    ]) {
      const [mx, my] = transform.fromScene(x, y);
      // Within 100 m: the grid's straight edges are slightly curved in EPSG:3857.
      expect(mx).toBeGreaterThan(xmin - 100);
      expect(mx).toBeLessThan(xmax + 100);
      expect(my).toBeGreaterThan(ymin - 100);
      expect(my).toBeLessThan(ymax + 100);
    }
    // No larger than the grid, give or take the same.
    const [wx, wy] = transform.fromScene(-HX, -HY);
    const [ex, ny] = transform.fromScene(HX, HY);
    expect(xmax - xmin).toBeLessThan(ex - wx + 1000);
    expect(ymax - ymin).toBeLessThan(ny - wy + 1000);
    expect(plan.request!.width).toBeLessThanOrEqual(DEM_MAX_WIDTH);
    expect(plan.request!.height).toBeLessThanOrEqual(DEM_MAX_HEIGHT);
  });

  it('plans nothing when the view is turned away from the grid', () => {
    const away = nearView(60);
    const shifted: CameraState = {
      ...away,
      position: [away.position[0] + 10 * HX, away.position[1], away.position[2]],
      focalPoint: [away.focalPoint[0] + 10 * HX, away.focalPoint[1], away.focalPoint[2]],
    };
    const plan = planDem(footprint(shifted), transform);
    expect(plan.request).toBeNull();
    expect(plan.estimate.note).toBe('outside data area');
  });

  it('plans a DEM request around the grid centre from 60 km out', () => {
    const fp = footprint(nearView(60));
    expect(fp.missesGround).toBe(false);
    const plan = planDem(fp, transform);
    const [cx, cy] = transform.fromScene(0, 0);
    const [xmin, ymin, xmax, ymax] = plan.request!.bbox;
    expect(cx).toBeGreaterThan(xmin);
    expect(cx).toBeLessThan(xmax);
    expect(cy).toBeGreaterThan(ymin);
    expect(cy).toBeLessThan(ymax);
    expect(plan.request!.width).toBeGreaterThan(1);
  });

  it('plans 3DEP for the same view with a stub project', async () => {
    const [cx, cy] = transform.fromScene(0, 0);
    const half = 200_000;
    const toLonLat = (x: number, y: number) => proj4('EPSG:3857').inverse([x, y]);
    const ring = [
      toLonLat(cx - half, cy - half),
      toLonLat(cx + half, cy - half),
      toLonLat(cx + half, cy + half),
      toLonLat(cx - half, cy + half),
    ];
    const project: EptProject = {
      name: 'Synthetic_2024',
      eptUrl: 'https://example.invalid/synthetic/ept.json',
      points: 1000,
      year: 2024,
      bbox3857: [cx - half, cy - half, cx + half, cy + half],
      bboxLonLat: [ring[0][0], ring[0][1], ring[2][0], ring[2][1]],
      polygon: [[[...ring, ring[0]]]],
    };
    const cube: Bounds3 = [cx - half, cy - half, -half, cx + half, cy + half, half];
    const fetchFn = vi.fn<RemoteFetch>(async (url) =>
      url.endsWith('ept.json')
        ? Response.json({
            bounds: cube,
            boundsConforming: cube,
            span: 128,
            points: 1000,
            dataType: 'laszip',
            hierarchyType: 'json',
            srs: { horizontal: '3857' },
            schema: [{ name: 'X' }, { name: 'Y' }, { name: 'Z' }],
          })
        : Response.json({ '0-0-0-0': 1000 }),
    );

    const plan = await planEpt(
      footprint(nearView(60)),
      DEFAULT_EPT_SETTINGS,
      transform,
      { projects: [project], cache: new EptCache(fetchFn) },
      new AbortController().signal,
    );
    expect(plan.selections.map((s) => s.project.name)).toEqual(['Synthetic_2024']);
    expect(plan.estimate).toMatchObject({ points: 1000, requests: 1 });

    const whole = await planEpt(
      footprint(resetView(GRID_BOUNDS)),
      DEFAULT_EPT_SETTINGS,
      transform,
      { projects: [project], cache: new EptCache(fetchFn) },
      new AbortController().signal,
    );
    expect(whole.selections.map((s) => s.project.name)).toEqual(['Synthetic_2024']);
    expect(whole.estimate.points).toBe(1000);
  });
});
