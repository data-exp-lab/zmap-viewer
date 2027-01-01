import { SURFACE_FORMATS } from '@data-exp-lab/geo';

/** Every dataset directory describes itself with this file. */
export const LAYOUT_FILE = 'layout.json';

export interface SurfaceLayout {
  /** Stable id. */
  id: string;
  /** Name shown in the viewer. */
  label: string;
  /** Grid file name inside the layout's `gridDir`. */
  file: string;
  /** The file's format, one of SURFACE_FORMATS (`zmap`, `esri-ascii`, `surfer`, `geotiff`); ZMAP when left out. */
  format?: string;
  /** Unit of the grid's elevations: the file's if it says (GeoTIFF), else feet for ZMAP and metres for the others. */
  unit?: 'ft' | 'm';
  /** The grid's CRS (EPSG code, proj4 or WKT), when the file does not say; the scene's when nothing does. */
  crs?: string;
  /** CSS hex color, e.g. `#4e79a7`. */
  color: string;
  /** Optional display position; see `displayOrder`. */
  'z-order'?: number;
}

/** A geo-registered image (a GeoTIFF) shown draped on a surface. */
export interface ImageLayout {
  /** Stable id, distinct from every surface's. */
  id: string;
  label: string;
  /** Path of the GeoTIFF inside the dataset directory. */
  file: string;
}

/**
 * A set of drilled holes from CSV or dBASE tables: a collar table and data tables, or data tables alone
 * (see `readHoleTables`). Each hole becomes a layer, `<id>:<hole id>`.
 */
export interface HoleSetLayout {
  /** Stable id, distinct from every surface's and image's. */
  id: string;
  label: string;
  /** Paths inside the dataset directory: CSV or `.dbf` tables, and a `.dbf`'s `.cpg` and `.prj`. */
  files: string[];
  /** Unit of depths and elevations in the tables; the schema's, else feet. */
  unit?: 'ft' | 'm';
  /** A hole schema's id (presets or plugins'); found from the tables' columns when absent. */
  schema?: string;
  /** CRS of x and y columns (EPSG code, proj4 or WKT); else a `.dbf`'s `.prj`, the schema's, or the scene's. */
  crs?: string;
}

/**
 * Data read by a data type that a plugin contributes (see docs/data-plugins.md), shown as one
 * layer: for example a table of sample points.
 */
export interface DataLayout {
  /** Stable id, distinct from every other layer's. */
  id: string;
  label: string;
  /** The data type's id, such as `point-table`. */
  type: string;
  /** Paths inside the dataset directory. */
  files: string[];
  /** The data type's own options; it checks them when the data loads. */
  options?: Record<string, unknown>;
  /** Whether its layer starts shown; the data type's choice when left out. */
  visible?: boolean;
  /** False leaves this data out of the default view of a dataset with no grid surfaces. */
  frame?: boolean;
}

/** What a dataset contains and where. Paths are relative to the dataset directory. */
export interface DatasetLayout {
  /** Directory of the grid files; only a layout with `surfaces: []` may leave it out. */
  gridDir?: string;
  /** Shallowest to deepest. Empty when the dataset is only `data` or `holes`. */
  surfaces: SurfaceLayout[];
  /** The `.prj` with the scene's CRS (WKT). One of `prjPath` and `crs` is required. */
  prjPath?: string;
  /** The scene's CRS as an EPSG code, proj4 or WKT, for data that names its own CRS and has no `.prj`. */
  crs?: string;
  /** Images to drape on the surfaces; they load the first time they are shown. */
  images?: ImageLayout[];
  /** Drilled holes; they load the first time one is shown. */
  holes?: HoleSetLayout[];
  /** Data read by plugins' data types; each loads the first time it is shown. */
  data?: DataLayout[];
  /** Editor hint pointing at the JSON Schema; ignored by the viewer. */
  $schema?: string;
}

/** What a user writes in `layout.json`: `surfaces` may be left out to load every grid file in `gridDir`. */
export type SourceLayout = Omit<DatasetLayout, 'surfaces'> & { surfaces?: SurfaceLayout[] };

const LAYOUT_KEYS = new Set(['$schema', 'gridDir', 'surfaces', 'prjPath', 'crs', 'images', 'holes', 'data']);
const DATA_KEYS = new Set(['id', 'label', 'type', 'files', 'options', 'visible', 'frame']);
const HOLE_SET_KEYS = new Set(['id', 'label', 'files', 'unit', 'schema', 'crs']);
const IMAGE_KEYS = new Set(['id', 'label', 'file']);

/** A relative path that stays inside the dataset directory. */
function isInsidePath(p: string): boolean {
  return p !== '' && !p.startsWith('/') && !p.includes('\\') && !/^[a-z]+:/i.test(p) && p.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..');
}
const SURFACE_KEYS = new Set(['id', 'label', 'file', 'format', 'unit', 'crs', 'color', 'z-order']);

const isCrs = (c: unknown): boolean => typeof c === 'string' && c.trim() !== '' && c.length <= 20000;
const FORMATS: readonly string[] = SURFACE_FORMATS;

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

/**
 * A layout that lists nothing and names no grid directory, only its CRS: an empty scene (#129),
 * framed on the first file opened into it.
 */
export function isEmptyLayout(layout: SourceLayout): boolean {
  return !layout.surfaces?.length && !layout.images?.length && !layout.data?.length && !layout.holes?.length && layout.gridDir === undefined;
}

/** Checks a parsed `layout.json` as a user writes it: `surfaces` may be missing, or empty if `data` or `holes` lists something. */
export function validateSourceLayout(raw: unknown, where: string): SourceLayout {
  const layout = raw as SourceLayout;
  for (const key of Object.keys(layout ?? {})) {
    if (!LAYOUT_KEYS.has(key)) throw new Error(`${where}: unknown key ${JSON.stringify(key)}`);
  }
  const ids = new Set<string>();
  if (layout?.surfaces !== undefined && !Array.isArray(layout.surfaces)) throw new Error(`${where}: surfaces must be a list`);
  for (const s of layout?.surfaces ?? []) {
    for (const key of Object.keys(s)) {
      if (!SURFACE_KEYS.has(key)) throw new Error(`${where}: surface ${s.id}: unknown key ${JSON.stringify(key)}`);
    }
    if (!/^[a-z0-9_]+$/.test(s.id)) throw new Error(`${where}: surface id ${JSON.stringify(s.id)} must be [a-z0-9_]+`);
    if (ids.has(s.id)) throw new Error(`${where}: duplicate surface id ${s.id}`);
    if (!/^#[0-9a-fA-F]{6}$/.test(s.color)) throw new Error(`${where}: surface ${s.id}: color must be #rrggbb`);
    if (!s.label || !s.file) throw new Error(`${where}: surface ${s.id}: label and file are required`);
    if (s.format !== undefined && !FORMATS.includes(s.format)) {
      throw new Error(`${where}: surface ${s.id}: unknown format ${JSON.stringify(s.format)} (known: ${FORMATS.join(', ')})`);
    }
    if (s.unit !== undefined && s.unit !== 'ft' && s.unit !== 'm') throw new Error(`${where}: surface ${s.id}: unit must be "ft" or "m"`);
    if (s.crs !== undefined && !isCrs(s.crs)) throw new Error(`${where}: surface ${s.id}: crs must be a coordinate system`);
    if (s['z-order'] !== undefined && !Number.isFinite(s['z-order'])) {
      throw new Error(`${where}: surface ${s.id}: z-order must be a number`);
    }
    ids.add(s.id);
  }
  if (layout?.images !== undefined && !Array.isArray(layout.images)) throw new Error(`${where}: images must be a list`);
  for (const im of layout?.images ?? []) {
    const name = typeof im?.id === 'string' ? im.id : JSON.stringify(im?.id);
    for (const key of Object.keys(im ?? {})) {
      if (!IMAGE_KEYS.has(key)) throw new Error(`${where}: image ${name}: unknown key ${JSON.stringify(key)}`);
    }
    if (typeof im.id !== 'string' || !/^[a-z0-9_]+$/.test(im.id)) throw new Error(`${where}: image id ${name} must be [a-z0-9_]+`);
    if (ids.has(im.id)) throw new Error(`${where}: image id ${im.id} is already used`);
    if (typeof im.label !== 'string' || !im.label) throw new Error(`${where}: image ${im.id}: label is required`);
    if (typeof im.file !== 'string' || !isInsidePath(im.file)) {
      throw new Error(`${where}: image ${im.id}: file must be a relative path inside the dataset directory`);
    }
    ids.add(im.id);
  }
  if (layout?.holes !== undefined && !Array.isArray(layout.holes)) throw new Error(`${where}: holes must be a list`);
  for (const h of layout?.holes ?? []) {
    const name = typeof h?.id === 'string' ? h.id : JSON.stringify(h?.id);
    for (const key of Object.keys(h ?? {})) {
      if (!HOLE_SET_KEYS.has(key)) throw new Error(`${where}: hole set ${name}: unknown key ${JSON.stringify(key)}`);
    }
    if (typeof h.id !== 'string' || !/^[a-z0-9_]+$/.test(h.id)) throw new Error(`${where}: hole set id ${name} must be [a-z0-9_]+`);
    if (ids.has(h.id)) throw new Error(`${where}: hole set id ${h.id} is already used`);
    if (typeof h.label !== 'string' || !h.label) throw new Error(`${where}: hole set ${h.id}: label is required`);
    if (!Array.isArray(h.files) || h.files.length === 0 || !h.files.every((f: unknown) => typeof f === 'string' && isInsidePath(f))) {
      throw new Error(`${where}: hole set ${h.id}: files must be relative paths inside the dataset directory`);
    }
    if (h.unit !== undefined && h.unit !== 'ft' && h.unit !== 'm') throw new Error(`${where}: hole set ${h.id}: unit must be "ft" or "m"`);
    if (h.schema !== undefined && (typeof h.schema !== 'string' || !/^[a-z0-9_-]+$/.test(h.schema))) throw new Error(`${where}: hole set ${h.id}: schema must be a schema id`);
    if (h.crs !== undefined && !isCrs(h.crs)) throw new Error(`${where}: hole set ${h.id}: crs must be a coordinate system`);
    ids.add(h.id);
  }
  if (layout?.data !== undefined && !Array.isArray(layout.data)) throw new Error(`${where}: data must be a list`);
  for (const d of layout?.data ?? []) {
    const name = typeof d?.id === 'string' ? d.id : JSON.stringify(d?.id);
    for (const key of Object.keys(d ?? {})) {
      if (!DATA_KEYS.has(key)) throw new Error(`${where}: data ${name}: unknown key ${JSON.stringify(key)}`);
    }
    if (typeof d.id !== 'string' || !/^[a-z0-9_]+$/.test(d.id)) throw new Error(`${where}: data id ${name} must be [a-z0-9_]+`);
    if (ids.has(d.id)) throw new Error(`${where}: data id ${d.id} is already used`);
    if (typeof d.label !== 'string' || !d.label) throw new Error(`${where}: data ${d.id}: label is required`);
    if (typeof d.type !== 'string' || !/^[a-z0-9-]+$/.test(d.type)) throw new Error(`${where}: data ${d.id}: type must be [a-z0-9-]+`);
    if (!Array.isArray(d.files) || d.files.length === 0 || !d.files.every((f: unknown) => typeof f === 'string' && isInsidePath(f))) {
      throw new Error(`${where}: data ${d.id}: files must be relative paths inside the dataset directory`);
    }
    if (d.options !== undefined && (typeof d.options !== 'object' || d.options === null || Array.isArray(d.options))) {
      throw new Error(`${where}: data ${d.id}: options must be an object`);
    }
    if (d.visible !== undefined && typeof d.visible !== 'boolean') throw new Error(`${where}: data ${d.id}: visible must be true or false`);
    if (d.frame !== undefined && typeof d.frame !== 'boolean') throw new Error(`${where}: data ${d.id}: frame must be true or false`);
    ids.add(d.id);
  }
  const noGrids = layout.surfaces?.length === 0;
  if (!isEmptyLayout(layout)) {
    if (noGrids && !layout.data?.length && !layout.holes?.length) throw new Error(`${where}: no surfaces, data or holes`);
    if (layout.gridDir === undefined ? !noGrids : !layout.gridDir) throw new Error(`${where}: gridDir is required`);
  }
  if (!layout.prjPath && layout.crs === undefined) throw new Error(`${where}: prjPath (or crs) is required`);
  if (layout.prjPath !== undefined && (typeof layout.prjPath !== 'string' || !isInsidePath(layout.prjPath))) {
    throw new Error(`${where}: prjPath must be a relative path inside the dataset directory`);
  }
  if (layout.crs !== undefined && !isCrs(layout.crs)) throw new Error(`${where}: crs must be a coordinate system`);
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

/** Every file a layout names, relative to the dataset directory: what a build copies. */
export function datasetFiles(layout: DatasetLayout): string[] {
  return [
    ...(layout.prjPath ? [layout.prjPath] : []),
    ...layout.surfaces.map((s) => gridPath(layout, s)),
    ...(layout.images ?? []).map((im) => im.file),
    ...(layout.holes ?? []).flatMap((h) => h.files),
    ...(layout.data ?? []).flatMap((d) => d.files),
  ];
}

/** Path of a surface's grid file relative to the dataset directory. */
export function gridPath(layout: DatasetLayout, s: SurfaceLayout): string {
  return `${layout.gridDir}/${s.file}`;
}
