import { displayOrder, gridPath, LAYOUT_FILE, parseLayout, type DatasetLayout } from './layout.ts';
import { gridStats, type RegularGrid } from './grid.ts';
import { gridReader } from './readers.ts';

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
export type Fetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<Response>;

export function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}


/** Reads `layout.json` and every grid it lists from the dataset served at `baseUrl`. */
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
      let grid: RegularGrid;
      try {
        grid = await gridReader(s.format).read(await r.arrayBuffer(), { name: s.file });
      } catch (err) {
        throw new Error(`${url}: ${err instanceof Error ? err.message : String(err)}`);
      }
      return { id: s.id, label: s.label, color: s.color, grid, ...gridStats(grid) };
    }),
  );
  return { layout, surfaces };
}
