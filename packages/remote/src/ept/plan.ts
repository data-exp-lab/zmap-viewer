/** Chooses the 3DEP EPT projects and octree nodes to fetch for a view footprint, and estimates their size. */
import proj4 from 'proj4';
import type { SceneTransform, Footprint } from '@data-exp-lab/geo';
import type { Point2 } from '@data-exp-lab/core';
import { POINT_MEMORY_BYTES, type RemotePlan } from '../types.ts';
import { nodeBounds, nodeSpacing, type EptCache, type EptDataset, type EptNode } from './ept.ts';
import { contains, ringIntersectsPolygon } from './geometry.ts';
import type { EptProject, Ring } from './index.ts';

export { ringIntersectsPolygon };

export interface EptSettings {
  /** Finest point spacing to ask for, meters on the ground. */
  finestSpacingM: number;
  /** Points above which fetching needs a confirmation. */
  budgetPoints: number;
  /** Point spacing relative to the size of a screen pixel on the ground. */
  resolutionFactor: number;
  groundOnly: boolean;
}

export const DEFAULT_EPT_SETTINGS: EptSettings = {
  finestSpacingM: 2,
  budgetPoints: 2_000_000,
  resolutionFactor: 1,
  groundOnly: true,
};

export interface EptSelection {
  project: EptProject;
  ept: EptDataset;
  /** Deepest selected depth: the one giving the target spacing, or less if the hierarchy ends first. */
  maxDepth: number;
  /** What `finestSpacingM` alone asks for, whatever the view. */
  finest: { depth: number; spacingM: number };
  /** Ground spacing at `maxDepth`, meters. */
  spacingM: number;
  /** Breadth-first. */
  nodes: EptNode[];
  /** Polygons of newer chosen projects, EPSG:3857: their area is left to them. */
  exclude: Ring[][];
}

export interface EptPlan extends RemotePlan {
  selections: EptSelection[];
  /** The footprint's polygon, EPSG:3857. Points outside it are dropped after fetching. */
  quad: Point2[];
  groundOnly: boolean;
}

export interface EptPlanSources {
  projects: readonly EptProject[];
  cache: Pick<EptCache, 'open'>;
  /** Compressed bytes per point measured in earlier fetches, by `ept.json` URL. */
  bytesPerPoint?: (eptUrl: string) => number | undefined;
}

export const GROUND_ONLY_MEMORY_NOTE = 'memory lower after filtering; amount unknown until fetched';

/**
 * Download size: measured compressed bytes per point where known, otherwise the uncompressed size,
 * which makes the total an upper bound. Undefined when neither is known for some project.
 */
function downloadBytes(
  selections: readonly EptSelection[],
  bytesPerPoint: EptPlanSources['bytesPerPoint'],
): { bytes: number; bytesUpperBound: boolean } | undefined {
  let bytes = 0;
  let bytesUpperBound = false;
  for (const { project, ept, nodes } of selections) {
    const points = nodes.reduce((sum, n) => sum + n.points, 0);
    const measured = bytesPerPoint?.(project.eptUrl);
    if (measured !== undefined) bytes += points * measured;
    else if (ept.metadata.pointBytes !== undefined) {
      bytes += points * ept.metadata.pointBytes;
      bytesUpperBound = true;
    } else return undefined;
  }
  return { bytes, bytesUpperBound };
}

/** Samples per side of the view's bounding box when choosing projects. */
const CHOICE_SAMPLES = 32;

const yearOf = (p: EptProject) => p.year ?? -Infinity;

const projectContains = (p: EptProject, point: number[]) => p.polygon.some((part) => contains(part, point));

/**
 * The projects that are the newest at some place in the view, found at a grid of sample points.
 * Projects with no year count as oldest. A view that no sample shows inside a project, such as a
 * sliver along an edge, gets the overlapping projects of the newest overlapping year.
 */
export function chooseProjects(projects: readonly EptProject[], quadLonLat: Ring): EptProject[] {
  const overlapping = projects.filter((p) => p.polygon.some((part) => ringIntersectsPolygon(quadLonLat, part)));
  if (overlapping.length === 0) return [];

  const xs = quadLonLat.map((p) => p[0]);
  const ys = quadLonLat.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const samples: number[][] = [...quadLonLat];
  for (let i = 0; i < CHOICE_SAMPLES; i++) {
    for (let j = 0; j < CHOICE_SAMPLES; j++) {
      const point = [x0 + ((i + 0.5) / CHOICE_SAMPLES) * (x1 - x0), y0 + ((j + 0.5) / CHOICE_SAMPLES) * (y1 - y0)];
      if (contains([quadLonLat], point)) samples.push(point);
    }
  }

  const chosen = new Set<EptProject>();
  for (const point of samples) {
    const here = overlapping.filter((p) => projectContains(p, point));
    const newest = Math.max(...here.map(yearOf));
    for (const p of here) if (yearOf(p) === newest) chosen.add(p);
  }
  if (chosen.size === 0) {
    const newest = Math.max(...overlapping.map(yearOf));
    return overlapping.filter((p) => yearOf(p) === newest);
  }
  return overlapping.filter((p) => chosen.has(p));
}

async function selectNodes(
  { metadata, hierarchy }: EptDataset,
  quad: Ring,
  maxDepth: number,
  signal: AbortSignal,
  onSubtreeRequest: () => void,
): Promise<EptNode[]> {
  const inView = ({ key }: EptNode) => {
    const [xmin, ymin, , xmax, ymax] = nodeBounds(metadata.cube, key);
    const box = [
      [xmin, ymin],
      [xmax, ymin],
      [xmax, ymax],
      [xmin, ymax],
    ];
    return ringIntersectsPolygon(quad, [box]);
  };

  const selected: EptNode[] = [];
  let level = [await hierarchy.getRoot(signal)].filter(inView);
  for (let depth = 0; level.length > 0; depth++) {
    selected.push(...level);
    if (depth >= maxDepth) break;
    const children = await Promise.all(level.map((n) => hierarchy.getChildren(n.key, signal, onSubtreeRequest)));
    level = children.flat().filter(inView);
  }
  // A node without points has no data to request, though its descendants may.
  return selected.filter((n) => n.points > 0);
}

const EMPTY_REASONS = {
  'view misses the ground': 'The center of the view does not see the ground.',
  'outside data area': 'The view is outside the area of the dataset.',
  'could not transform view': 'The view could not be transformed to map coordinates.',
  'outside coverage': 'No 3DEP point cloud project covers the view.',
};

function emptyPlan(quad: Point2[], { groundOnly }: EptSettings, note: keyof typeof EMPTY_REASONS): EptPlan {
  return {
    estimate: { points: 0, requests: 0, note },
    overBudget: false,
    summary: EMPTY_REASONS[note],
    selections: [],
    quad,
    groundOnly,
  };
}

/** The view footprint as an EPSG:3857 polygon. Null when there is no usable view. */
export function eptFetchArea(footprint: Footprint, transform: Pick<SceneTransform, 'fromScene'>): Point2[] | null {
  if (footprint.missesGround || footprint.polygon.length === 0) return null;
  const quad = footprint.polygon.map(([x, y]) => transform.fromScene(x, y));
  return quad.flat().every(Number.isFinite) ? quad : null;
}

export async function planEpt(
  footprint: Footprint,
  settings: EptSettings,
  transform: Pick<SceneTransform, 'fromScene' | 'sceneToLonLat'>,
  { projects, cache, bytesPerPoint }: EptPlanSources,
  signal: AbortSignal,
): Promise<EptPlan> {
  if (footprint.missesGround) return emptyPlan([], settings, 'view misses the ground');
  if (footprint.polygon.length === 0) return emptyPlan([], settings, 'outside data area');
  const quad = eptFetchArea(footprint, transform);
  const latitude = transform.sceneToLonLat(...footprint.center)[1];
  if (!quad || !Number.isFinite(latitude)) {
    return emptyPlan([], settings, 'could not transform view');
  }

  const mercator = proj4('EPSG:3857');
  const quadLonLat = quad.map((p) => mercator.inverse(p));
  const chosen = chooseProjects(projects, quadLonLat);
  if (chosen.length === 0) return emptyPlan(quad, settings, 'outside coverage');

  const groundSpacing = Math.max(settings.finestSpacingM, footprint.groundMetersPerPixel * settings.resolutionFactor);
  const groundScale = Math.cos((latitude * Math.PI) / 180);

  let subtreeRequests = 0;
  const selections = await Promise.all(
    chosen.map(async (project): Promise<EptSelection> => {
      const ept = await cache.open(project.eptUrl, signal);
      const rootSpacing = nodeSpacing(ept.metadata.cube, ept.metadata.span, 0);
      const depthFor = (spacingM: number) =>
        Math.max(0, Math.ceil(Math.log2((rootSpacing * groundScale) / spacingM)));
      const spacingAt = (depth: number) => (rootSpacing * groundScale) / 2 ** depth;
      const targetDepth = depthFor(groundSpacing);
      const nodes = await selectNodes(ept, quad, targetDepth, signal, () => subtreeRequests++);
      // A key starts with its depth.
      const maxDepth = Math.max(0, ...nodes.map((n) => parseInt(n.key, 10)));
      const finestDepth = depthFor(settings.finestSpacingM);
      const finest = { depth: finestDepth, spacingM: spacingAt(finestDepth) };
      const exclude = chosen
        .filter((other) => yearOf(other) > yearOf(project))
        .flatMap((other) => other.polygon.map((part) => part.map((ring) => ring.map((p) => mercator.forward(p)))));
      return { project, ept, maxDepth, finest, spacingM: spacingAt(maxDepth), nodes, exclude };
    }),
  );

  const nodes = selections.flatMap((s) => s.nodes);
  const points = nodes.reduce((sum, n) => sum + n.points, 0);
  const names = chosen.map((p) => `${p.name} (${p.year ?? 'year unknown'})`).join(', ');

  const notes = [
    ...(subtreeRequests > 0 ? [`${subtreeRequests} hierarchy subtree file(s) fetched while planning`] : []),
    ...(settings.groundOnly && points > 0 ? [GROUND_ONLY_MEMORY_NOTE] : []),
  ];
  const spacings = selections.map((s) => `${s.project.name} (${s.project.year ?? 'year unknown'}) at ${Number(s.spacingM.toPrecision(2))} m`);

  return {
    estimate: {
      points,
      ...downloadBytes(selections, bytesPerPoint),
      memoryBytes: points * POINT_MEMORY_BYTES,
      requests: nodes.length,
      ...(notes.length > 0 && { note: notes.join(' · ') }),
    },
    overBudget: points > settings.budgetPoints,
    budget: settings.budgetPoints,
    summary: `${points.toLocaleString('en-US')} points from ${names}`,
    contentText: spacings.join(', '),
    selections,
    quad,
    groundOnly: settings.groundOnly,
  };
}
