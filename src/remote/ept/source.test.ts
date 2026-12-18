import { describe, expect, it, vi } from 'vitest';
import type { Footprint } from '@data-exp-lab/geo';
import type { Point2 } from '@data-exp-lab/core';
import { remoteSources } from '../sources';
import type { RemoteContext } from '../types';
import { EptCache, type Bounds3 } from './ept';
import type { fetchEptPoints } from './fetch';
import type { EptProject, Ring } from './index';
import { DEFAULT_EPT_SETTINGS } from './plan';
import { createEptSource, eptSource } from './source';

// Around the equator, where EPSG:3857 units are close to ground meters.
const SIZE = 1024;
const cube: Bounds3 = [0, 0, -512, SIZE, SIZE, 512];
const ring: Ring = [
  [-0.001, -0.001],
  [0.01, -0.001],
  [0.01, 0.01],
  [-0.001, 0.01],
  [-0.001, -0.001],
];
const project: EptProject = {
  name: 'IL_Test_2021',
  eptUrl: 'https://example.invalid/IL_Test_2021/ept.json',
  points: 1,
  year: 2021,
  bbox3857: [0, 0, SIZE, SIZE],
  bboxLonLat: [-0.001, -0.001, 0.01, 0.01],
  polygon: [[ring]],
};

const cache = new EptCache(async (url) =>
  url.endsWith('ept.json')
    ? Response.json({
        bounds: cube,
        boundsConforming: cube,
        span: 128,
        points: 1,
        dataType: 'laszip',
        hierarchyType: 'json',
        srs: { horizontal: '3857' },
        schema: [
          { name: 'X', size: 4 },
          { name: 'Y', size: 4 },
          { name: 'Z', size: 4 },
        ],
      })
    : Response.json({ '0-0-0-0': 1_800_000, '1-0-0-0': 1000 }),
);

const ctx = {
  transform: {
    fromScene: (x: number, y: number): Point2 => [x, y],
    sceneToLonLat: (): Point2 => [0, 0],
  },
} as unknown as RemoteContext;

function view(origin: number): Footprint {
  const [lo, hi] = [origin + 1, origin + 100];
  const corners: Footprint['corners'] = [
    [lo, lo],
    [hi, lo],
    [hi, hi],
    [lo, hi],
  ];
  return {
    corners,
    polygon: corners,
    bbox: [lo, hi, lo, hi],
    center: [origin + 50, origin + 50],
    groundMetersPerPixel: 0.1,
    clipped: false,
    missesGround: false,
  };
}

const signal = new AbortController().signal;
const fetchPoints = vi.fn<typeof fetchEptPoints>();
const source = createEptSource({ projects: [project], cache }, fetchPoints);

describe('eptSource', () => {
  it('is registered, with the documented defaults', () => {
    expect(remoteSources).toContain(eptSource);
    expect(Object.fromEntries(eptSource.settingsSchema.map((f) => [f.key, f.default]))).toEqual(DEFAULT_EPT_SETTINGS);
    expect(eptSource.livePlanning).toBe(false);
  });

  it('describes the plan and what the finest spacing resolves to', async () => {
    const plan = await source.plan(view(0), DEFAULT_EPT_SETTINGS, ctx, signal);
    expect(plan.estimateText).toBe('IL_Test_2021 (2021) · 2 tiles · ~1.8M pts · ≤21.6 MB download · ~79.2 MB in memory · memory lower after filtering; amount unknown until fetched');
    expect(plan.contentText).toBe('IL_Test_2021 (2021) at 4 m');
    expect(plan.detailText).toBe('Projects: IL_Test_2021 (2021) at 4 m');
    // Spacing 8, 4, 2 m: the hierarchy ends at depth 1.
    expect(plan.settingNotes).toEqual({ finestSpacingM: 'depth 2 (2 m), this view depth 1 (4 m)' });
    expect(plan.summary).toBe('');

    const coarse = await source.plan(view(0), { ...DEFAULT_EPT_SETTINGS, finestSpacingM: 20 }, ctx, signal);
    expect(coarse.settingNotes).toEqual({ finestSpacingM: 'depth 0 (8 m)' });
    expect(coarse.estimateText).toContain('1 tile ·');
  });

  it('estimates the download from a measured ratio', async () => {
    const measured = createEptSource({ projects: [project], cache, bytesPerPoint: () => 1.5 }, fetchPoints);
    const plan = await measured.plan(view(0), DEFAULT_EPT_SETTINGS, ctx, signal);
    expect(plan.estimateText).toBe('IL_Test_2021 (2021) · 2 tiles · ~1.8M pts · ~2.7 MB download · ~79.2 MB in memory · memory lower after filtering; amount unknown until fetched');
  });

  it('counts the projects instead of naming them when there are several, and lists them in detailText', async () => {
    // Projects of the same year are all chosen where they overlap.
    const other: EptProject = { ...project, name: 'IL_Other_2021', eptUrl: 'https://example.invalid/IL_Other_2021/ept.json' };
    const several = createEptSource({ projects: [project, other], cache }, fetchPoints);
    const plan = await several.plan(view(0), DEFAULT_EPT_SETTINGS, ctx, signal);
    expect(plan.estimateText).toMatch(/^2 projects \(2021\) · 4 tiles · /);
    expect(plan.estimateText).not.toContain('IL_');
    expect(plan.contentText).toBe('2 projects at 4 m');
    expect(plan.detailText).toBe('Projects: IL_Test_2021 (2021) at 4 m, IL_Other_2021 (2021) at 4 m');
  });

  it('says when the view is outside coverage', async () => {
    const plan = await source.plan(view(1e6), DEFAULT_EPT_SETTINGS, ctx, signal);
    expect(plan.estimateText).toBe('Nothing to load (outside coverage)');
    expect(plan.summary).toBe('No 3DEP point cloud project covers the view.');
    expect(plan.settingNotes).toBeUndefined();
  });

  it('fetches the planned nodes', async () => {
    const plan = await source.plan(view(0), DEFAULT_EPT_SETTINGS, ctx, signal);
    const onProgress = vi.fn();
    await source.fetch(plan, ctx, signal, onProgress);
    expect(fetchPoints).toHaveBeenCalledWith(plan, ctx, signal, onProgress);
  });
});
