import { LAYOUT_FILE, type DataLayout, type DatasetLayout, type ImageLayout, type SourceLayout, type SurfaceLayout } from './layout.ts';
import { PALETTE } from './palette.ts';
import { sniffGridFormat } from '@data-exp-lab/formats';
import { readHeightField, surfaceUnit } from '@data-exp-lab/geo';
import { freeId } from '../model/ids.ts';
import { DEFAULT_SIMPLIFY_FEET, megabytes, type FoundShapefile } from './shapefileScan.ts';

/** A layout to complete by scanning its `gridDir`. */
export type ScanLayout = SourceLayout & { gridDir: string };

export interface SkippedFile {
  name: string;
  error: string;
}

/** Files that go with a grid or a shapefile and are never grids themselves. */
const SIDECAR = /\.(prj|tfw|tifw|tfwx|wld|aux\.xml|ovr|xml|cpg|dbf|shx|shp|sbn|sbx|qpj|lock)$/i;

/** Whether a file name in a scanned directory may be a grid: not hidden, not a sidecar (`.prj`, `.tfw`, `.aux.xml`...), not `layout.json`. */
export function isCandidateFile(name: string): boolean {
  return !name.startsWith('.') && !SIDECAR.test(name) && name !== LAYOUT_FILE;
}

/** A file in a scanned directory: its bytes, or its text. */
export interface CandidateFile {
  name: string;
  text?: string;
  bytes?: ArrayBuffer;
}

const stem = (name: string): string => name.replace(/\.[^.]*$/, '');

function baseId(name: string, fallback = 'surface'): string {
  const id = stem(name)
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return id || fallback;
}

function meanZ(values: Float32Array): number {
  let sum = 0;
  let n = 0;
  for (const v of values) {
    if (!Number.isNaN(v)) {
      sum += v;
      n++;
    }
  }
  return n === 0 ? -Infinity : sum / n;
}

const bytesOf = (f: CandidateFile): ArrayBuffer => f.bytes ?? (new TextEncoder().encode(f.text ?? '').buffer as ArrayBuffer);

/**
 * Directory mode: builds a fully listed layout from the candidate files of `source.gridDir`
 * (the caller filters them with {@link isCandidateFile}). Grids in any format the viewer reads
 * become surfaces, shallowest first; colour GeoTIFFs become images. `crsOf` gives a file's CRS from
 * a `.prj` or `.aux.xml` beside it. Without a `.prj` (or `crs`) in `source`, the scene takes the
 * first grid's CRS, so grids that name one are drawn as they are. Files that do not parse are
 * skipped. `shapefiles` become `data` entries, the first of each type shown; with them a directory
 * needs no grid, and without one the scene takes the CRS of the first that has a `.prj`. An
 * oversized one starts hidden and simplified, and does not frame the scene unless nothing else can.
 */
export async function resolveLayout(
  source: ScanLayout,
  files: CandidateFile[],
  crsOf: (name: string) => string | undefined = () => undefined,
  shapefiles: readonly FoundShapefile[] = [],
): Promise<{ layout: DatasetLayout; skipped: SkippedFile[] }> {
  const skipped: SkippedFile[] = [];
  const loaded: { name: string; z: number; format: string; crs?: string; ownCrs?: string }[] = [];
  const images: ImageLayout[] = [...(source.images ?? [])];
  const listed = new Set(images.map((im) => im.file));
  const joined = (name: string): string => (source.gridDir === '.' ? name : `${source.gridDir}/${name}`);
  const newImages: string[] = [];
  for (const f of [...files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    if (listed.has(joined(f.name))) continue;
    const bytes = bytesOf(f);
    const format = sniffGridFormat(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 4096)));
    if (!format) {
      skipped.push({ name: f.name, error: 'not a grid the viewer reads (ZMAP, ESRI ASCII, Surfer or GeoTIFF)' });
      continue;
    }
    try {
      const file = await readHeightField(bytes, format, f.name);
      if ((file.bands ?? 1) > 2) {
        newImages.push(f.name);
        continue;
      }
      const z = meanZ(file.grid.values) * (surfaceUnit(format, file.unit, undefined) === 'm' ? 1 / 0.3048 : 1);
      const crs = crsOf(f.name);
      loaded.push({ name: f.name, z, format, ...(crs ? { crs } : {}), ...(file.crs ? { ownCrs: file.crs } : {}) });
    } catch (err) {
      skipped.push({ name: f.name, error: err instanceof Error ? err.message : String(err) });
    }
  }
  if (loaded.length === 0 && shapefiles.length === 0) {
    const detail = skipped.map((s) => `\n  ${s.name}: ${s.error}`).join('');
    throw new Error(`no grid files found in ${source.gridDir}${detail}`);
  }
  loaded.sort((a, b) => (a.z === b.z ? 0 : b.z - a.z));

  const used = new Set<string>([...images.map((im) => im.id), ...(source.holes ?? []).map((h) => h.id), ...(source.data ?? []).map((d) => d.id)]);
  const surfaces: SurfaceLayout[] = loaded.map((f, k) => {
    const id = freeId(baseId(f.name), used);
    used.add(id);
    return { id, label: stem(f.name), file: f.name, ...(f.format !== 'zmap' ? { format: f.format } : {}), ...(f.crs ? { crs: f.crs } : {}), color: PALETTE[k % PALETTE.length] };
  });
  for (const name of newImages) {
    const id = freeId(baseId(name), used);
    used.add(id);
    images.push({ id, label: stem(name), file: joined(name) });
  }

  const framed = loaded.length > 0 || shapefiles.some((s) => !s.oversized);
  const shown = new Set<string>();
  const entries = shapefiles.map((s): DataLayout => {
    const id = freeId(baseId(s.name, 'shapefile'), used);
    used.add(id);
    const entry = { id, label: stem(s.name), type: s.type, files: s.files.map(joined) };
    if (s.oversized) {
      return {
        ...entry,
        label: `${entry.label} (${megabytes(s.oversized.bytes)} MB, loads simplified to ${DEFAULT_SIMPLIFY_FEET} ft)`,
        options: { simplify: DEFAULT_SIMPLIFY_FEET },
        visible: false,
        ...(framed ? { frame: false } : {}),
      };
    }
    const visible = !shown.has(s.type);
    shown.add(s.type);
    return { ...entry, visible };
  });

  let scene: Pick<DatasetLayout, 'prjPath' | 'crs'>;
  if (source.prjPath) scene = { prjPath: source.prjPath, ...(source.crs !== undefined ? { crs: source.crs } : {}) };
  else if (source.crs !== undefined) scene = { crs: source.crs };
  else if (loaded.length === 0) {
    const prj = shapefiles.find((s) => s.prj)?.prj;
    if (!prj) throw new Error(`no .prj, and none of the shapefiles in ${source.gridDir} has one: add a .prj`);
    scene = { prjPath: joined(prj) };
  } else {
    const first = loaded.find((f) => f.crs ?? f.ownCrs);
    if (!first) throw new Error(`no .prj, and none of the grids in ${source.gridDir} names its coordinate system: add a .prj`);
    scene = { crs: first.crs ?? first.ownCrs };
  }
  const withImages = images.length ? { images } : {};
  const holes = source.holes ? { holes: source.holes } : {};
  const data = source.data || entries.length ? { data: [...(source.data ?? []), ...entries] } : {};
  return { layout: { gridDir: source.gridDir, ...scene, surfaces, ...withImages, ...holes, ...data }, skipped };
}
