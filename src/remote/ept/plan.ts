/** Chooses the 3DEP EPT projects and octree nodes to fetch for a view footprint, and estimates their size. */
import proj4 from 'proj4';
import type { SceneTransform } from '../../geo/crs';
import type { Footprint, Point2 } from '../../scene/footprint';
import type { RemotePlan } from '../types';
import { nodeBounds, nodeSpacing, type EptCache, type EptDataset, type EptNode } from './ept';
import type { EptProject, Ring } from './index';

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
  groundOnly: false,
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
}

export interface EptPlan extends RemotePlan {
  selections: EptSelection[];
  /** The footprint's corners, EPSG:3857. */
  quad: Point2[];
  groundOnly: boolean;
}

export interface EptPlanSources {
  projects: readonly EptProject[];
  cache: Pick<EptCache, 'open'>;
}

function segmentsCross(a: number[], b: number[], c: number[], d: number[]): boolean {
  const side = (p: number[], q: number[], r: number[]) =>
    Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

/** Even-odd over all the rings, so a point in a hole is outside. */
function contains(rings: Ring[], [x, y]: number[]): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i];
      const [bx, by] = ring[j];
      if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) inside = !inside;
    }
  }
  return inside;
}

/** Whether a simple ring overlaps a polygon given as an outer ring and its holes. */
export function ringIntersectsPolygon(ring: Ring, polygon: Ring[]): boolean {
  if (ring.some((p) => contains(polygon, p)) || polygon[0].some((p) => contains([ring], p))) return true;
  return ring.some((a, i) => {
    const b = ring[(i + 1) % ring.length];
    return polygon.some((other) => other.some((c, j) => segmentsCross(a, b, c, other[(j + 1) % other.length])));
  });
}

/** All the overlapping projects of the newest overlapping year. Projects with no year count as oldest. */
export function chooseProjects(projects: readonly EptProject[], quadLonLat: Ring): EptProject[] {
  const overlapping = projects.filter((p) => p.polygon.some((part) => ringIntersectsPolygon(quadLonLat, part)));
  const year = (p: EptProject) => p.year ?? -Infinity;
  const newest = Math.max(...overlapping.map(year));
  return overlapping.filter((p) => year(p) === newest);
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
  'zoom in': 'The view is too far out to plan; zoom in.',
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

export async function planEpt(
  footprint: Footprint,
  settings: EptSettings,
  transform: Pick<SceneTransform, 'fromScene' | 'sceneToLonLat'>,
  { projects, cache }: EptPlanSources,
  signal: AbortSignal,
): Promise<EptPlan> {
  if (footprint.tooFar) return emptyPlan([], settings, 'zoom in');
  const quad = footprint.corners.map(([x, y]) => transform.fromScene(x, y));
  const latitude = transform.sceneToLonLat(...footprint.center)[1];
  if (!quad.flat().every(Number.isFinite) || !Number.isFinite(latitude)) {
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
      return { project, ept, maxDepth, finest, spacingM: spacingAt(maxDepth), nodes };
    }),
  );

  const nodes = selections.flatMap((s) => s.nodes);
  const points = nodes.reduce((sum, n) => sum + n.points, 0);
  const names = chosen.map((p) => `${p.name} (${p.year ?? 'year unknown'})`).join(', ');

  return {
    estimate: {
      points,
      requests: nodes.length,
      ...(subtreeRequests > 0 && { note: `${subtreeRequests} hierarchy subtree file(s) fetched while planning` }),
    },
    overBudget: points > settings.budgetPoints,
    summary: `${points.toLocaleString('en-US')} points from ${names}`,
    selections,
    quad,
    groundOnly: settings.groundOnly,
  };
}
