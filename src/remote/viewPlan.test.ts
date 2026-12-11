import proj4 from 'proj4';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { SYNTHETIC_PRJ } from '../../scripts/lib/synthetic.ts';
import { createSceneTransform, type SceneTransform } from '../geo/crs';
import { computeFootprint, DEFAULT_GROUND_FT, type CameraState } from '../scene/footprint';
import type { Vec3 } from '../scene/layers';
import { planDem } from './dem/plan';
import { EptCache, type Bounds3 } from './ept/ept';
import type { EptProject } from './ept/index';
import { DEFAULT_EPT_SETTINGS, planEpt } from './ept/plan';
import type { RemoteFetch } from './types';

/** As in `ZmapScene.vue`. */
const VE = 25;
const MAX_VIEW_METERS = 100_000;
const VIEWPORT = { width: 1200, height: 800 };
const VIEW_ANGLE = 30;

let transform: SceneTransform;

beforeAll(async () => {
  transform = await createSceneTransform(SYNTHETIC_PRJ);
});

function footprint(camera: CameraState) {
  return computeFootprint({
    camera,
    viewport: VIEWPORT,
    verticalExaggeration: VE,
    maxDistance: MAX_VIEW_METERS / transform.linearUnitMeters,
    linearUnitMeters: transform.linearUnitMeters,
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
  it('asks to zoom in for the reset view of a large grid', () => {
    // 80 x 95 nodes at 24,000 ft, as the synthetic grid used to be, and z from -12,000 to 1,500 ft.
    const hx = (79 * 24_000) / 2;
    const hy = (94 * 24_000) / 2;
    const fp = footprint(resetView([-hx, hx, -hy, hy, -12_000 * VE, 1_500 * VE]));
    expect(fp.tooFar).toBe(true);
    const plan = planDem(fp, transform);
    expect(plan.request).toBeNull();
    expect(plan.estimate.note).toBe('zoom in');
    expect(plan.summary).toBe('The view is too far out to plan; zoom in.');
  });

  it('plans a DEM request around the grid centre from 60 km out', () => {
    const fp = footprint(nearView(60));
    expect(fp.tooFar).toBe(false);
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
  });
});
