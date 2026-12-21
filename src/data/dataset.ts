import { displayOrder, gridPath, LAYOUT_FILE, parseLayout, type DatasetLayout } from './layout.ts';
import { gridExtent, gridStats, type RegularGrid } from '@data-exp-lab/formats';
import { inFeet, readHeightField, sameCoordinates, surfaceUnit } from '@data-exp-lab/geo';
import { crsLabel, loadSceneCrs } from '../geo/sceneCrs.ts';

export interface Surface {
  id: string;
  label: string;
  color: string;
  grid: RegularGrid;
  zmin: number;
  zmax: number;
  nullCount: number;
}

export interface Dataset {
  layout: DatasetLayout;
  /** In display order. */
  surfaces: Surface[];
}

export const DATA_BASE_URL = `${import.meta.env.BASE_URL}data/`;

export class DatasetMissingError extends Error {
  constructor(url: string) {
    super(`No dataset at ${url}: run \`npm run synth\``);
    this.name = 'DatasetMissingError';
  }
}

/** What the viewer reads files with: `fetch`, or a stand-in for files given another way. */
export type { Fetch } from '@data-exp-lab/core';
import type { Fetch } from '@data-exp-lab/core';

export function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}


/**
 * Reads `layout.json` and every grid it lists from the dataset served at `baseUrl`. Grids are kept
 * as their files have them; one whose CRS is not the scene's is refused, as it would need
 * reprojecting. The scene's CRS is read only if a grid names its own.
 */
export async function loadDataset(baseUrl: string = DATA_BASE_URL, fetchFn: Fetch = fetch): Promise<Dataset> {
  const layoutUrl = `${baseUrl}${LAYOUT_FILE}`;
  const res = await fetchFn(layoutUrl);
  if (res.status === 404) throw new DatasetMissingError(layoutUrl);
  if (!res.ok) throw new Error(`Failed to load ${layoutUrl}: HTTP ${res.status}`);
  const layout = parseLayout(await res.text(), layoutUrl);
  let sceneCrs: Promise<string> | undefined;

  const surfaces = await Promise.all(
    displayOrder(layout.surfaces).map(async (s): Promise<Surface> => {
      const url = `${baseUrl}${encodePath(gridPath(layout, s))}`;
      const r = await fetchFn(url);
      if (!r.ok) throw new Error(`Failed to load ${url}: HTTP ${r.status}`);
      let grid: RegularGrid;
      try {
        const file = await readHeightField(await r.arrayBuffer(), s.format, s.file);
        if ((file.bands ?? 1) > 2) throw new Error(`a colour image of ${file.bands} bands, not a height field: list it under images`);
        const crs = s.crs ?? file.crs;
        if (crs !== undefined) {
          const scene = await (sceneCrs ??= loadSceneCrs(layout, baseUrl, fetchFn));
          checkSameCrs(crs, scene, file.grid);
        }
        grid = inFeet(file.grid, surfaceUnit(s.format, file.unit, s.unit));
      } catch (err) {
        throw new Error(`${url}: ${err instanceof Error ? err.message : String(err)}`);
      }
      return { id: s.id, label: s.label, color: s.color, grid, ...gridStats(grid) };
    }),
  );
  return { layout, surfaces };
}

/** Throws unless a grid in `crs` lies in the scene's coordinates as it is. */
export function checkSameCrs(crs: string, sceneDefinition: string, grid: RegularGrid): void {
  const [x0, x1, y0, y1] = gridExtent(grid);
  if (sameCoordinates(crs, sceneDefinition, [x0, x1, y0, y1], Math.min(grid.dx, grid.dy) / 100)) return;
  throw new Error(`the grid is in ${crsLabel(crs)} and the scene in ${crsLabel(sceneDefinition)}; grids in another CRS than the scene's are not reprojected yet`);
}
