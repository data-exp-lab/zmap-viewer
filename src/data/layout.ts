import { GRID_READERS } from './readers.ts';

/** Every dataset directory describes itself with this file. */
export const LAYOUT_FILE = 'layout.json';

export interface SurfaceLayout {
  /** Stable id. */
  id: string;
  /** Name shown in the viewer. */
  label: string;
  /** Grid file name inside the layout's `gridDir`. */
  file: string;
  /** The file's format, a key of GRID_READERS; ZMAP when left out. */
  format?: string;
  /** CSS hex color, e.g. `#4e79a7`. */
  color: string;
  /** Optional display position; see `displayOrder`. */
  'z-order'?: number;
}

/** What a dataset contains and where. Paths are relative to the dataset directory. */
export interface DatasetLayout {
  gridDir: string;
  /** Shallowest to deepest. */
  surfaces: SurfaceLayout[];
  prjPath: string;
  /** Editor hint pointing at the JSON Schema; ignored by the viewer. */
  $schema?: string;
}

/** What a user writes in `layout.json`: `surfaces` may be left out to load every ZMAP file in `gridDir`. */
export type SourceLayout = Omit<DatasetLayout, 'surfaces'> & { surfaces?: SurfaceLayout[] };

const LAYOUT_KEYS = new Set(['$schema', 'gridDir', 'surfaces', 'prjPath']);
const SURFACE_KEYS = new Set(['id', 'label', 'file', 'format', 'color', 'z-order']);

/** Parses and checks the text of a `layout.json`; `where` names it in error messages. */
export function parseLayout(text: string, where: string): DatasetLayout {
  return validateLayout(parseJson(text, where), where);
}

/** Like {@link parseLayout}, but `surfaces` may be missing. */
export function parseSourceLayout(text: string, where: string): SourceLayout {
  return validateSourceLayout(parseJson(text, where), where);
}

function parseJson(text: string, where: string): unknown {
  try {
    return JSON.parse(text);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`${where} is not valid JSON (${msg}). Check for a trailing comma or a comment.`);
  }
}

/** Checks a fully listed layout, the shape the browser reads; `where` names it in error messages. */
export function validateLayout(raw: unknown, where: string): DatasetLayout {
  const layout = validateSourceLayout(raw, where);
  if (!layout.surfaces) throw new Error(`${where}: no surfaces`);
  return layout as DatasetLayout;
}

/** Checks a parsed `layout.json` as a user writes it: `surfaces` may be missing but not empty. */
export function validateSourceLayout(raw: unknown, where: string): SourceLayout {
  const layout = raw as SourceLayout;
  for (const key of Object.keys(layout ?? {})) {
    if (!LAYOUT_KEYS.has(key)) throw new Error(`${where}: unknown key ${JSON.stringify(key)}`);
  }
  const ids = new Set<string>();
  for (const s of layout?.surfaces ?? []) {
    for (const key of Object.keys(s)) {
      if (!SURFACE_KEYS.has(key)) throw new Error(`${where}: surface ${s.id}: unknown key ${JSON.stringify(key)}`);
    }
    if (!/^[a-z0-9_]+$/.test(s.id)) throw new Error(`${where}: surface id ${JSON.stringify(s.id)} must be [a-z0-9_]+`);
    if (ids.has(s.id)) throw new Error(`${where}: duplicate surface id ${s.id}`);
    if (!/^#[0-9a-fA-F]{6}$/.test(s.color)) throw new Error(`${where}: surface ${s.id}: color must be #rrggbb`);
    if (!s.label || !s.file) throw new Error(`${where}: surface ${s.id}: label and file are required`);
    if (s.format !== undefined && !(s.format in GRID_READERS)) {
      throw new Error(`${where}: surface ${s.id}: unknown format ${JSON.stringify(s.format)} (known: ${Object.keys(GRID_READERS).join(', ')})`);
    }
    if (s['z-order'] !== undefined && !Number.isFinite(s['z-order'])) {
      throw new Error(`${where}: surface ${s.id}: z-order must be a number`);
    }
    ids.add(s.id);
  }
  if (layout?.surfaces !== undefined && ids.size === 0) throw new Error(`${where}: no surfaces`);
  if (!layout.gridDir || !layout.prjPath) throw new Error(`${where}: gridDir and prjPath are required`);
  return layout;
}

/**
 * Surfaces in display order: those with a `z-order` first, ascending, then the rest in list order.
 * Ties keep list order.
 */
export function displayOrder(surfaces: SurfaceLayout[]): SurfaceLayout[] {
  const withZ = surfaces.filter((s) => s['z-order'] !== undefined);
  const withoutZ = surfaces.filter((s) => s['z-order'] === undefined);
  return [...withZ.sort((a, b) => a['z-order']! - b['z-order']!), ...withoutZ];
}

/** Path of a surface's ZMAP file relative to the dataset directory. */
export function gridPath(layout: DatasetLayout, s: SurfaceLayout): string {
  return `${layout.gridDir}/${s.file}`;
}
