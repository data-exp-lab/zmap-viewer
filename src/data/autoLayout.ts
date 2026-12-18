import { LAYOUT_FILE, type DatasetLayout, type SourceLayout, type SurfaceLayout } from './layout.ts';
import { PALETTE } from './palette.ts';
import { parseZmap } from '@data-exp-lab/formats';

export interface SkippedFile {
  name: string;
  error: string;
}

/** Whether a file name in a scanned directory may be a ZMAP grid: not hidden, not a `.prj`, not `layout.json`. */
export function isCandidateFile(name: string): boolean {
  return !name.startsWith('.') && !/\.prj$/i.test(name) && name !== LAYOUT_FILE;
}

const stem = (name: string): string => name.replace(/\.[^.]*$/, '');

function baseId(name: string): string {
  const id = stem(name)
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return id || 'surface';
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

/**
 * Directory mode: builds a fully listed layout from the candidate files of `source.gridDir`
 * (the caller filters them with {@link isCandidateFile}). Files that do not parse are skipped.
 */
export function resolveLayout(
  source: SourceLayout,
  files: { name: string; text: string }[],
): { layout: DatasetLayout; skipped: SkippedFile[] } {
  const skipped: SkippedFile[] = [];
  const loaded: { name: string; z: number }[] = [];
  for (const f of [...files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    try {
      loaded.push({ name: f.name, z: meanZ(parseZmap(f.text).values) });
    } catch (err) {
      skipped.push({ name: f.name, error: err instanceof Error ? err.message : String(err) });
    }
  }
  if (loaded.length === 0) {
    const detail = skipped.map((s) => `\n  ${s.name}: ${s.error}`).join('');
    throw new Error(`no ZMAP files found in ${source.gridDir}${detail}`);
  }
  loaded.sort((a, b) => (a.z === b.z ? 0 : b.z - a.z));

  const used = new Set<string>([...(source.images ?? []).map((im) => im.id), ...(source.holes ?? []).map((h) => h.id), ...(source.data ?? []).map((d) => d.id)]);
  const surfaces: SurfaceLayout[] = loaded.map((f, k) => {
    const base = baseId(f.name);
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}_${n}`;
    used.add(id);
    return { id, label: stem(f.name), file: f.name, color: PALETTE[k % PALETTE.length] };
  });
  const images = source.images ? { images: source.images } : {};
  const holes = source.holes ? { holes: source.holes } : {};
  const data = source.data ? { data: source.data } : {};
  return { layout: { gridDir: source.gridDir, prjPath: source.prjPath, surfaces, ...images, ...holes, ...data }, skipped };
}
