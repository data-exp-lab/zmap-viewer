import proj4 from 'proj4';
import { describe, expect, it, vi } from 'vitest';
import type { Footprint } from '@data-exp-lab/geo';
import type { Point2 } from '@data-exp-lab/core';
import type { RemoteFetch } from '../types.ts';
import { EptCache, type Bounds3 } from './ept.ts';
import type { EptProject, Ring } from './index.ts';
import { POINT_MEMORY_BYTES } from '../types.ts';
import { DEFAULT_EPT_SETTINGS, GROUND_ONLY_MEMORY_NOTE, eptFetchArea, planEpt, ringIntersectsPolygon, type EptSettings } from './plan.ts';

const X = -9_900_000;
const Y = 4_800_000;
const SIZE = 1024;

const lonLat = (x: number, y: number) => proj4('EPSG:3857').inverse([x, y]);

function rectangle(xmin: number, ymin: number, xmax: number, ymax: number): [Point2, Point2, Point2, Point2] {
  return [
    [xmin, ymin],
    [xmax, ymin],
    [xmax, ymax],
    [xmin, ymax],
  ];
}

/** Scene units are EPSG:3857 meters; the latitude is fixed, so 60° doubles ground sizes. */
function transformAt(latitude: number) {
  return {
    fromScene: (x: number, y: number): Point2 => [x, y],
    sceneToLonLat: (): Point2 => [-89, latitude],
  };
}

/** Coordinates relative to (X, Y). */
function view(xmin: number, ymin: number, xmax: number, ymax: number, groundMetersPerPixel = 0.1): Footprint {
  const corners = rectangle(X + xmin, Y + ymin, X + xmax, Y + ymax);
  return {
    corners,
    polygon: corners,
    bbox: [X + xmin, X + xmax, Y + ymin, Y + ymax],
    center: [X + (xmin + xmax) / 2, Y + (ymin + ymax) / 2],
    groundMetersPerPixel,
    clipped: false,
    missesGround: false,
  };
}

/** A project covering a square whose cube starts at (X + west, Y), with a root spacing of 8. */
function project(name: string, year: number | null, west: number) {
  const ring = rectangle(X + west, Y, X + west + SIZE, Y + SIZE).map(([x, y]) => lonLat(x, y));
  const entry: EptProject = {
    name,
    eptUrl: `https://example.invalid/${name}/ept.json`,
    points: 1,
    year,
    bbox3857: [X + west, Y, X + west + SIZE, Y + SIZE],
    bboxLonLat: [ring[0][0], ring[0][1], ring[2][0], ring[2][1]],
    polygon: [[[...ring, ring[0]]]],
  };
  const cube: Bounds3 = [X + west, Y, -512, X + west + SIZE, Y + SIZE, 512];
  return { entry, cube };
}

const west = project('IL_West_D22', 2022, 0);
const east = project('IL_East_D22', 2022, SIZE);
const old = project('IL_Old_2015', 2015, 0);
const newer = project('IL_East_2024', 2024, SIZE);
const PROJECTS = [west.entry, east.entry, old.entry];

// 1-0-0-0 is in the south-west quadrant and 1-1-1-0 in the north-east one.
const HIERARCHY: Record<string, Record<string, number>> = {
  '0-0-0-0': { '0-0-0-0': 1000, '1-0-0-0': 100, '1-1-1-0': 200, '2-0-0-0': -1, '2-3-3-0': 5 },
  '2-0-0-0': { '2-0-0-0': 10, '3-0-0-0': 1 },
};

function fakeCache() {
  const fetchFn = vi.fn<RemoteFetch>(async (url) => {
    const [name, ...path] = new URL(url).pathname.slice(1).split('/');
    if (path[0] === 'ept.json') {
      return Response.json({
        bounds: [west, east, old, newer].find((p) => p.entry.name === name)!.cube,
        boundsConforming: west.cube,
        span: 128,
        points: 1,
        dataType: 'laszip',
        hierarchyType: 'json',
        srs: { horizontal: '3857' },
        schema: [
          { name: 'X', size: 4 },
          { name: 'Y', size: 4 },
          { name: 'Z', size: 4 },
          { name: 'Classification', size: 1 },
        ],
      });
    }
    return Response.json(HIERARCHY[path[1].replace('.json', '')]);
  });
  return { cache: new EptCache(fetchFn), fetchFn };
}

const signal = new AbortController().signal;

function plan(
  footprint: Footprint,
  settings: Partial<EptSettings> = {},
  { latitude = 0, cache = fakeCache().cache, projects = PROJECTS } = {},
) {
  const all = { ...DEFAULT_EPT_SETTINGS, ...settings };
  return planEpt(footprint, all, transformAt(latitude), { projects, cache }, signal);
}

const names = async (footprint: Footprint, projects = PROJECTS) =>
  (await plan(footprint, {}, { projects })).selections.map((s) => s.project.name);

describe('project choice', () => {
  it('takes every overlapping project of the newest year', async () => {
    expect(await names(view(1000, 100, 1100, 200))).toEqual(['IL_West_D22', 'IL_East_D22']);
    expect(await names(view(100, 100, 200, 200))).toEqual(['IL_West_D22']);
  });

  it('falls back to older and undated projects only where nothing newer overlaps', async () => {
    const undated = { ...east.entry, year: null };
    const projects = [old.entry, undated];
    expect(await names(view(100, 100, 200, 200), projects)).toEqual(['IL_Old_2015']);
    expect(await names(view(1100, 100, 1200, 200), projects)).toEqual(['IL_East_D22']);
  });

  it('takes the newest project at each place in the view', async () => {
    const projects = [old.entry, newer.entry];
    expect(await names(view(900, 100, 1100, 200), projects)).toEqual(['IL_Old_2015', 'IL_East_2024']);
    expect(await names(view(100, 100, 200, 200), projects)).toEqual(['IL_Old_2015']);
    // Where a newer project covers the whole view, the older one is left out.
    expect(await names(view(100, 100, 200, 200), [old.entry, west.entry])).toEqual(['IL_West_D22']);
  });

  it('leaves the area of newer chosen projects to them', async () => {
    const result = await plan(view(900, 100, 1100, 200), {}, { projects: [old.entry, newer.entry] });
    const [older, newest] = result.selections;
    expect(newest.exclude).toEqual([]);
    expect(older.exclude).toHaveLength(1);
    const xs = older.exclude[0][0].map((p) => p[0]);
    expect(Math.min(...xs)).toBeCloseTo(X + SIZE, 3);
    expect(Math.max(...xs)).toBeCloseTo(X + 2 * SIZE, 3);
  });

  it('plans nothing, without requests, outside every project', async () => {
    const { cache, fetchFn } = fakeCache();
    const result = await plan(view(0, 5000, 100, 5100), {}, { cache });
    expect(result).toMatchObject({
      selections: [],
      estimate: { points: 0, requests: 0, note: 'outside coverage' },
      overBudget: false,
    });
    expect((await plan(view(NaN, 0, 1, 1), {}, { cache })).selections).toEqual([]);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('depth', () => {
  const footprint = view(0, 0, 100, 100);

  // Node spacing is 8, 4, 2, 1 in 3857 units.
  it.each([
    [2.1, 0, 2],
    [2.1, 60, 1],
    [100, 0, 0],
  ])('for a %s m target at latitude %s is %s', async (finestSpacingM, latitude, depth) => {
    expect((await plan(footprint, { finestSpacingM }, { latitude })).selections[0].maxDepth).toBe(depth);
  });

  it('uses the screen resolution when it is coarser than the finest spacing', async () => {
    const result = await plan(view(0, 0, 100, 100, 2.1), { resolutionFactor: 2 });
    expect(result.selections[0].maxDepth).toBe(1);
  });

  it('stops where the hierarchy does', async () => {
    const [selection] = (await plan(view(0, 0, 100, 100, 0.001), { finestSpacingM: 0.001 })).selections;
    expect(selection.maxDepth).toBe(3);
    expect(selection.nodes.map((n) => n.key)).toEqual(['0-0-0-0', '1-0-0-0', '2-0-0-0', '3-0-0-0']);
  });
});

describe('selection and estimate', () => {
  const footprint = view(0, 0, 100, 100);

  it('culls nodes outside the footprint and adds up every depth', async () => {
    const result = await plan(footprint, { finestSpacingM: 2.1 });
    expect(result.selections[0].nodes.map((n) => n.key)).toEqual(['0-0-0-0', '1-0-0-0', '2-0-0-0']);
    expect(result.estimate).toMatchObject({ points: 1110, requests: 3 });
    expect(result.summary).toBe('1,110 points from IL_West_D22 (2022)');
  });

  it('flags plans over the budget', async () => {
    expect((await plan(footprint, { finestSpacingM: 2.1, budgetPoints: 1110 })).overBudget).toBe(false);
    expect((await plan(footprint, { finestSpacingM: 2.1, budgetPoints: 1109 })).overBudget).toBe(true);
  });

  it('bounds the download by the uncompressed size until a ratio is measured', async () => {
    const bound = await plan(footprint, { finestSpacingM: 2.1 });
    expect(bound.estimate).toMatchObject({ bytes: 1110 * 13, bytesUpperBound: true, memoryBytes: 1110 * POINT_MEMORY_BYTES });
    expect(bound.budget).toBe(DEFAULT_EPT_SETTINGS.budgetPoints);

    const measured = await planEpt(
      footprint,
      { ...DEFAULT_EPT_SETTINGS, finestSpacingM: 2.1 },
      transformAt(0),
      { projects: PROJECTS, cache: fakeCache().cache, bytesPerPoint: (url) => (url === west.entry.eptUrl ? 2.5 : undefined) },
      signal,
    );
    expect(measured.estimate.bytes).toBe(1110 * 2.5);
    expect(measured.estimate.bytesUpperBound).toBe(false);
  });

  it('notes that ground-only memory is unknown before the fetch', async () => {
    const { cache } = fakeCache();
    await plan(footprint, {}, { cache });
    const result = await plan(footprint, { finestSpacingM: 2.1, groundOnly: true }, { cache });
    expect(result.estimate.note).toBe(GROUND_ONLY_MEMORY_NOTE);
    expect(result.estimate.memoryBytes).toBe(1110 * POINT_MEMORY_BYTES);
  });

  it('describes the projects and spacing for the status line', async () => {
    expect((await plan(footprint, { finestSpacingM: 2.1 })).contentText).toBe('IL_West_D22 (2022) at 2 m');
  });

  it('reports the subtree files it had to fetch', async () => {
    const { cache } = fakeCache();
    const settings = { finestSpacingM: 2.1, groundOnly: false };
    const first = await plan(footprint, settings, { cache });
    expect(first.estimate.note).toBe('1 hierarchy subtree file(s) fetched while planning');
    const second = await plan(footprint, settings, { cache });
    expect(second.estimate.note).toBeUndefined();
  });
});

describe('ringIntersectsPolygon', () => {
  const outer: Ring = rectangle(0, 0, 10, 10);
  const hole: Ring = rectangle(2, 2, 8, 8);

  it.each<[string, Ring, boolean]>([
    ['inside', rectangle(0.5, 0.5, 1, 1), true],
    ['around', rectangle(-5, -5, 15, 15), true],
    ['crossing without a vertex inside', rectangle(-5, 4, 15, 6), true],
    ['within a hole', rectangle(4, 4, 6, 6), false],
    ['apart', rectangle(20, 20, 30, 30), false],
  ])('handles a ring %s', (_, ring, expected) => {
    expect(ringIntersectsPolygon(ring, [outer, hole])).toBe(expected);
  });
});

describe('eptFetchArea', () => {
  const transform = { fromScene: transformAt(40).fromScene };

  it('returns the footprint polygon in 3857 without needing any project', () => {
    const fp = view(0, 0, 500, 300);
    expect(eptFetchArea(fp, transform)).toEqual(fp.polygon);
    const tri = { ...fp, polygon: [[0, 0], [10, 0], [5, 8]] as Footprint['polygon'] };
    expect(eptFetchArea(tri, transform)).toEqual(tri.polygon);
  });

  it('is null when the view misses the ground, the polygon is empty or it does not transform', () => {
    const fp = view(0, 0, 500, 300);
    expect(eptFetchArea({ ...fp, missesGround: true }, transform)).toBeNull();
    expect(eptFetchArea({ ...fp, polygon: [] }, transform)).toBeNull();
    expect(eptFetchArea(fp, { fromScene: () => [NaN, NaN] })).toBeNull();
  });
});
