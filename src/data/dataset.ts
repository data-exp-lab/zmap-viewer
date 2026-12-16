import { displayOrder, gridPath, LAYOUT_FILE, parseLayout, type DatasetLayout } from './layout.ts';
import { parseZmap, type ZmapGrid } from './zmap.ts';

export interface Surface {
  id: string;
  label: string;
  color: string;
  grid: ZmapGrid;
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

export type Fetch =(url: string) => Promise<Response>;

export function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

export function gridStats(grid: ZmapGrid): Pick<Surface, 'zmin' | 'zmax' | 'nullCount'> {
  let zmin = Infinity;
  let zmax = -Infinity;
  let nullCount = 0;
  for (const v of grid.values) {
    if (Number.isNaN(v)) {
      nullCount++;
      continue;
    }
    if (v < zmin) zmin = v;
    if (v > zmax) zmax = v;
  }
  return { zmin, zmax, nullCount };
}

/** Reads `layout.json` and every ZMAP grid it lists from the dataset served at `baseUrl`. */
export async function loadDataset(baseUrl: string = DATA_BASE_URL, fetchFn: Fetch = fetch): Promise<Dataset> {
  const layoutUrl = `${baseUrl}${LAYOUT_FILE}`;
  const res = await fetchFn(layoutUrl);
  if (res.status === 404) throw new DatasetMissingError(layoutUrl);
  if (!res.ok) throw new Error(`Failed to load ${layoutUrl}: HTTP ${res.status}`);
  const layout = parseLayout(await res.text(), layoutUrl);

  const surfaces = await Promise.all(
    displayOrder(layout.surfaces).map(async (s): Promise<Surface> => {
      const url = `${baseUrl}${encodePath(gridPath(layout, s))}`;
      const r = await fetchFn(url);
      if (!r.ok) throw new Error(`Failed to load ${url}: HTTP ${r.status}`);
      let grid: ZmapGrid;
      try {
        grid = parseZmap(await r.text());
      } catch (err) {
        throw new Error(`${url}: ${err instanceof Error ? err.message : String(err)}`);
      }
      return { id: s.id, label: s.label, color: s.color, grid, ...gridStats(grid) };
    }),
  );
  return { layout, surfaces };
}
