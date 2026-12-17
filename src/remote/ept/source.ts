/** USGS 3DEP lidar point clouds as a remote layer. */
import { formatCount, formatDownload, formatMemory } from '../format';
import type { RemoteSource } from '../types';
import { eptCache } from './ept';
import { measuredBytesPerPoint } from './sizes';
import { fetchEptPoints } from './fetch';
import ilIndex from './il-index.json';
import type { EptProject } from './index';
import { DEFAULT_EPT_SETTINGS, eptFetchArea, planEpt, type EptPlan, type EptPlanSources, type EptSelection, type EptSettings } from './plan';

function spacingText({ depth, spacingM }: EptSelection['finest']): string {
  return `depth ${depth} (${Number(spacingM.toPrecision(2))} m)`;
}

/** The depth the finest spacing resolves to, and the view's if it stops short of that. */
function resolvedSpacing(selections: readonly EptSelection[]): string {
  const texts = selections.map(({ finest, maxDepth, spacingM }) =>
    maxDepth < finest.depth
      ? `${spacingText(finest)}, this view ${spacingText({ depth: maxDepth, spacingM })}`
      : spacingText(finest),
  );
  if (new Set(texts).size === 1) return texts[0];
  return texts.map((text, i) => `${selections[i].project.name}: ${text}`).join('; ');
}

function projectName({ project }: EptSelection): string {
  return `${project.name} (${project.year ?? 'year unknown'})`;
}

function plural(n: number, one: string, many: string): string {
  return `${formatCount(n)} ${n === 1 ? one : many}`;
}

function spread(values: readonly number[], format: (v: number) => string): string {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  return lo === hi ? format(lo) : `${format(lo)}–${format(hi)}`;
}

/** The project's name for one project; for several, how many and which years, as the list can be long. */
function projectsText(selections: readonly EptSelection[]): string {
  if (selections.length === 1) return projectName(selections[0]);
  const years = selections.flatMap(({ project }) => (project.year === null ? [] : [project.year]));
  const count = plural(selections.length, 'project', 'projects');
  return years.length > 0 ? `${count} (${spread(years, String)})` : count;
}

function metersText(m: number): string {
  return `${Number(m.toPrecision(2))} m`;
}

function contentText(selections: readonly EptSelection[]): string {
  if (selections.length === 1) return `${projectName(selections[0])} at ${metersText(selections[0].spacingM)}`;
  return `${plural(selections.length, 'project', 'projects')} at ${spread(
    selections.map((s) => s.spacingM),
    (m) => String(Number(m.toPrecision(2))),
  )} m`;
}

function detailText(selections: readonly EptSelection[]): string {
  return `Projects: ${selections.map((s) => `${projectName(s)} at ${metersText(s.spacingM)}`).join(', ')}`;
}

function estimateText({ selections, estimate }: EptPlan): string {
  if (selections.length === 0) return `Nothing to load (${estimate.note})`;
  const tiles = estimate.requests!;
  return [
    projectsText(selections),
    `${formatCount(tiles)} ${tiles === 1 ? 'tile' : 'tiles'}`,
    `~${formatCount(estimate.points)} pts`,
    formatDownload(estimate),
    estimate.memoryBytes !== undefined && formatMemory(estimate.memoryBytes),
    estimate.note,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function createEptSource(
  sources: EptPlanSources,
  fetchPoints: typeof fetchEptPoints,
): RemoteSource<EptSettings> {
  return {
    id: 'usgs-3dep-lidar',
    kind: 'points',
    label: 'USGS 3DEP lidar',
    settingsSchema: [
      {
        type: 'number',
        key: 'finestSpacingM',
        label: 'Finest spacing',
        unit: 'm',
        min: 0.1,
        step: 0.1,
        default: DEFAULT_EPT_SETTINGS.finestSpacingM,
      },
      {
        type: 'number',
        key: 'budgetPoints',
        label: 'Suggested budget',
        unit: 'points',
        min: 0,
        step: 100_000,
        default: DEFAULT_EPT_SETTINGS.budgetPoints,
      },
      { type: 'checkbox', key: 'groundOnly', label: 'Ground only', default: DEFAULT_EPT_SETTINGS.groundOnly },
      {
        type: 'number',
        key: 'resolutionFactor',
        label: 'Resolution factor',
        min: 0.25,
        step: 0.25,
        default: DEFAULT_EPT_SETTINGS.resolutionFactor,
      },
    ],
    defaultSettings: DEFAULT_EPT_SETTINGS,
    attribution: 'Lidar: USGS 3D Elevation Program, Entwine Point Tiles on AWS Open Data',
    // Planning reads project metadata and hierarchy files from S3.
    livePlanning: false,

    fetchArea: eptFetchArea,

    async plan(footprint, settings, ctx, signal) {
      const plan = await planEpt(footprint, settings, ctx.transform, sources, signal);
      return {
        ...plan,
        // The status line already names the projects and counts.
        summary: plan.selections.length > 0 ? '' : plan.summary,
        estimateText: estimateText(plan),
        ...(plan.selections.length > 0 && {
          contentText: contentText(plan.selections),
          detailText: detailText(plan.selections),
          settingNotes: { finestSpacingM: resolvedSpacing(plan.selections) },
        }),
      };
    },

    async fetch(plan, ctx, signal, onProgress) {
      return { kind: 'points', points: await fetchPoints(plan as EptPlan, ctx, signal, onProgress) };
    },
  };
}

export const eptSource = createEptSource(
  { projects: ilIndex as unknown as EptProject[], cache: eptCache, bytesPerPoint: measuredBytesPerPoint },
  fetchEptPoints,
);
