/** The ISGS statewide lidar DEM as a remote layer. */
import type { RemoteSource } from '@data-exp-lab/remote';
import { fetchDemGrid } from './fetch';
import { DEFAULT_DEM_SETTINGS, demFetchArea, planDem, type DemPlan, type DemSettings } from './plan';
import { demGridToPoints } from './points';

export const demSource: RemoteSource<DemSettings> = {
  id: 'isgs-statewide-dem',
  kind: 'points',
  label: 'ISGS statewide DEM',
  settingsSchema: [
    {
      type: 'number',
      key: 'budgetPixels',
      label: 'Suggested budget',
      unit: 'pixels',
      min: 0,
      step: 100_000,
      default: DEFAULT_DEM_SETTINGS.budgetPixels,
    },
    {
      type: 'number',
      key: 'resolutionFactor',
      label: 'Resolution factor',
      min: 0.25,
      step: 0.25,
      default: DEFAULT_DEM_SETTINGS.resolutionFactor,
    },
  ],
  defaultSettings: DEFAULT_DEM_SETTINGS,
  attribution: 'Elevation: ISGS Illinois statewide lidar DEM (data.isgs.illinois.edu)',
  livePlanning: true,

  fetchArea(footprint, transform) {
    const b = demFetchArea(footprint, transform);
    return b && [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]];
  },

  async plan(footprint, settings, ctx) {
    return planDem(footprint, ctx.transform, settings);
  },

  async fetch(plan, ctx, signal) {
    const grid = await fetchDemGrid(plan as DemPlan, ctx.fetch, signal);
    return { kind: 'points', points: demGridToPoints(grid, ctx.transform, ctx.origin) };
  },
};
