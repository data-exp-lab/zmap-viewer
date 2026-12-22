import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { validateLayout } from '../../src/data/layout.ts';
import { parseZmap } from '@data-exp-lab/formats';
import { DatasetMissingError, loadDataset } from '../../src/data/dataset.ts';
import { LAYOUT_FILE, displayOrder, readLayout, type SurfaceLayout } from '../surfaces.config.ts';
import { SYNTHETIC_CEILING_FT, SYNTHETIC_LAYOUT, makeSynthetic, type SyntheticSummary } from './synthetic.ts';

const OPTS = { nx: 48, ny: 36, spacing: 45000, maxImageSize: 300 };

let root: string;
let src: string;
let summary: SyntheticSummary;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'zmap-viewer-synth-'));
  src = join(root, 'dataset');
  summary = makeSynthetic(src, OPTS);
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const SURFACES = SYNTHETIC_LAYOUT.surfaces;

function gridPath(dir: string, k: number): string {
  return join(dir, SYNTHETIC_LAYOUT.gridDir, SURFACES[k].file);
}

describe('dataset layouts', () => {
  it('synthetic: generic layer names, recorded in layout.json', async () => {
    expect(SURFACES.map((s) => s.file)).toEqual(SURFACES.map((_, k) => `layer_${k + 1}_top`));
    expect(SURFACES.map((s) => s.label)).toEqual(SURFACES.map((_, k) => `Layer ${k + 1} top`));
    const written = JSON.parse(readFileSync(join(src, LAYOUT_FILE), 'utf8'));
    expect(written).toEqual({ $schema: expect.any(String), ...SYNTHETIC_LAYOUT });
    expect(() => validateLayout(written, LAYOUT_FILE)).not.toThrow();
    expect(await readLayout(src)).toEqual({ layout: written, skipped: [] });
  });
});

describe('layout.json $schema', () => {
  it('is a relative path that resolves to the repo schema', () => {
    const written = JSON.parse(readFileSync(join(src, LAYOUT_FILE), 'utf8'));
    expect(written.$schema).not.toContain('\\');
    const resolved = resolve(src, written.$schema);
    expect(resolved).toBe(resolve(__dirname, '../../schemas/layout.schema.json'));
    expect(existsSync(resolved)).toBe(true);
  });
});

describe('readLayout modes', () => {
  const copyDataset = (name: string): string => {
    const dir = join(root, name);
    cpSync(src, dir, { recursive: true });
    return dir;
  };
  const ids = SURFACES.map((s) => s.id);

  it('with surfaces listed, loads exactly those', async () => {
    const dir = copyDataset('subset');
    const listed = [SURFACES[5], SURFACES[1]];
    writeFileSync(join(dir, LAYOUT_FILE), JSON.stringify({ ...SYNTHETIC_LAYOUT, surfaces: listed }));
    writeFileSync(join(dir, 'grids', 'junk.txt'), 'not a grid');
    const { layout, skipped } = await readLayout(dir);
    expect(layout.surfaces).toEqual(listed);
    expect(skipped).toEqual([]);
  });

  it('without surfaces, scans gridDir and reports files that do not parse', async () => {
    const dir = copyDataset('scan');
    writeFileSync(join(dir, LAYOUT_FILE), JSON.stringify({ gridDir: 'grids', prjPath: SYNTHETIC_LAYOUT.prjPath }));
    writeFileSync(join(dir, 'grids', 'junk.txt'), 'not a grid');
    writeFileSync(join(dir, 'grids', '.hidden'), 'x');
    mkdirSync(join(dir, 'grids', 'sub'));
    const { layout, skipped } = await readLayout(dir);
    expect(layout.surfaces.map((s) => s.id)).toEqual(ids);
    expect(layout.prjPath).toBe(SYNTHETIC_LAYOUT.prjPath);
    expect(skipped.map((s) => s.name)).toEqual(['junk.txt']);
  });

  it('without layout.json, uses the single .prj and scans the directory itself', async () => {
    const dir = join(root, 'flat');
    mkdirSync(dir);
    for (const s of SURFACES) copyFileSync(join(src, 'grids', s.file), join(dir, s.file));
    copyFileSync(join(src, SYNTHETIC_LAYOUT.prjPath), join(dir, 'p.prj'));
    const { layout, skipped } = await readLayout(dir);
    expect([layout.gridDir, layout.prjPath]).toEqual(['.', 'p.prj']);
    expect(layout.surfaces.map((s) => s.file)).toEqual(SURFACES.map((s) => s.file));
    expect(skipped).toEqual([]);
  });

  it('without layout.json, fails when the folder has no grids', async () => {
    const dir = join(root, 'noprj');
    mkdirSync(dir);
    await expect(readLayout(dir)).rejects.toThrow(/no grid files found/);
  });

  it('without layout.json, fails naming the .prj files when there are several', async () => {
    const dir = join(root, 'twoprj');
    mkdirSync(dir);
    writeFileSync(join(dir, 'a.prj'), 'x');
    writeFileSync(join(dir, 'b.PRJ'), 'x');
    await expect(readLayout(dir)).rejects.toThrow(/a\.prj, b\.PRJ.*layout\.json/);
  });
});

describe('synthetic grids', () => {
  it('parse with the generated size, spacing, empty nodes and z range', () => {
    for (const [k, s] of SURFACES.entries()) {
      const want = summary.grids[s.id];
      const grid = parseZmap(readFileSync(gridPath(src, k), 'utf8'));
      expect(grid.nx).toBe(OPTS.nx);
      expect(grid.ny).toBe(OPTS.ny);
      expect(grid.dx).toBeCloseTo(OPTS.spacing, 6);
      expect(grid.dy).toBeCloseTo(OPTS.spacing, 6);
      expect([grid.xmin, grid.ymin]).toEqual([want.xmin, want.ymin]);

      const finite = Array.from(grid.values).filter((v) => !Number.isNaN(v));
      expect(grid.values.length - finite.length).toBe(want.nullCount);
      expect(want.nullCount).toBeGreaterThan(0);
      expect(finite.length).toBeGreaterThan(0);
      expect(Math.min(...finite)).toBeCloseTo(want.zmin, 2);
      expect(Math.max(...finite)).toBeCloseTo(want.zmax, 2);
    }
  });

  it('are stacked shallowest to deepest', () => {
    const grids = SURFACES.map((_, k) => parseZmap(readFileSync(gridPath(src, k), 'utf8')));
    for (let k = 1; k < grids.length; k++) {
      for (let n = 0; n < grids[k].values.length; n++) {
        const upper = grids[k - 1].values[n];
        if (!Number.isNaN(upper)) expect(grids[k].values[n]).toBeLessThan(upper);
      }
    }
  });

  it('stay below the ground surface with the default options', () => {
    const grids = makeSynthetic(join(root, 'defaults')).grids;
    for (const g of Object.values(grids)) expect(g.zmax).toBeLessThan(SYNTHETIC_CEILING_FT);
  });

  it('is deterministic', () => {
    const again = join(root, 'again');
    makeSynthetic(again, OPTS);
    for (let k = 0; k < SURFACES.length; k++) {
      expect(readFileSync(gridPath(again, k), 'utf8')).toBe(readFileSync(gridPath(src, k), 'utf8'));
    }
  });
});

/** A fetch that serves `dir` at `http://test/`, answering 404 for missing files. */
function diskFetch(dir: string) {
  return async (url: string): Promise<Response> => {
    const file = join(dir, decodeURIComponent(new URL(url).pathname));
    return existsSync(file) ? new Response(readFileSync(file)) : new Response(null, { status: 404 });
  };
}

describe('loadDataset on synthetic data', () => {
  it('reads every grid named in layout.json, with labels, colors and statistics', async () => {
    const { surfaces } = await loadDataset('http://test/', diskFetch(src));
    expect(surfaces.map((e) => [e.id, e.label, e.color])).toEqual(SURFACES.map((s) => [s.id, s.label, s.color]));
    for (const e of surfaces) {
      const want = summary.grids[e.id];
      expect([e.grid.nx, e.grid.ny, e.nullCount]).toEqual([want.nx, want.ny, want.nullCount]);
      expect(e.zmin).toBeCloseTo(want.zmin, 2);
      expect(e.zmax).toBeCloseTo(want.zmax, 2);
    }
  });

  it('reports a directory without layout.json as missing', async () => {
    await expect(loadDataset('http://test/', diskFetch(join(root, 'nowhere')))).rejects.toBeInstanceOf(DatasetMissingError);
  });
});

describe('z-order', () => {
  const surf = (id: string, z?: number): SurfaceLayout => ({ id, label: id, file: id, color: '#000000', ...(z === undefined ? {} : { 'z-order': z }) });

  it('puts surfaces with a z-order first, ascending, then the rest in list order', () => {
    const list = [surf('a'), surf('b', 2), surf('c'), surf('d', -1), surf('e', 2), surf('f')];
    expect(displayOrder(list).map((s) => s.id)).toEqual(['d', 'b', 'e', 'a', 'c', 'f']);
  });

  it('keeps list order when no surface has one', () => {
    expect(displayOrder(SURFACES)).toEqual(SURFACES);
  });

  it('sets the viewer order from it', async () => {
    const layoutFile = join(src, LAYOUT_FILE);
    const original = readFileSync(layoutFile, 'utf8');
    const surfaces = SURFACES.map((s, k) => (k === 6 ? { ...s, 'z-order': 0 } : k === 2 ? { ...s, 'z-order': 1 } : s));
    try {
      writeFileSync(layoutFile, JSON.stringify({ ...SYNTHETIC_LAYOUT, surfaces }));
      const { surfaces: entries } = await loadDataset('http://test/', diskFetch(src));
      expect(entries.map((e) => e.id)).toEqual(
        ['layer_7_top', 'layer_3_top', 'layer_1_top', 'layer_2_top', 'layer_4_top', 'layer_5_top', 'layer_6_top', 'layer_8_top'],
      );
    } finally {
      writeFileSync(layoutFile, original);
    }
  });

  it('names layout.json when it is not valid JSON', async () => {
    const bad = mkdtempSync(join(root, 'badjson-'));
    writeFileSync(join(bad, LAYOUT_FILE), '{ "gridDir": "grids",\n}\n');
    await expect(readLayout(bad)).rejects.toThrow(/layout\.json is not valid JSON.*trailing comma/);
  });

  it('rejects a z-order that is not a number', async () => {
    const surfaces = SURFACES.map((s, k) => (k === 0 ? { ...s, 'z-order': 'top' } : s));
    const bad = mkdtempSync(join(root, 'bad-'));
    writeFileSync(join(bad, LAYOUT_FILE), JSON.stringify({ ...SYNTHETIC_LAYOUT, surfaces }));
    await expect(readLayout(bad)).rejects.toThrow(/z-order must be a number/);
  });
});

describe('synthetic holes', () => {
  it('reads back as holes whose formation tops lie on the synthetic surfaces', async () => {
    const { holeOffsetAt, readHoleTables } = await import('@data-exp-lab/formats');
    const { sampleGrid } = await import('@data-exp-lab/formats');
    const proj4 = (await import('proj4')).default;
    const { SYNTHETIC_PRJ } = await import('./synthetic.ts');
    const files = SYNTHETIC_LAYOUT.holes![0].files;
    const set = readHoleTables(files.map((f) => ({ name: f, text: readFileSync(join(src, f), 'utf8') })));
    expect(set.warnings).toEqual([]);
    expect(set.holes.length).toBeGreaterThan(0);
    expect(set.properties.map((p) => [p.name, p.shape, p.type])).toEqual([
      ['formation', 'intervals', 'category'],
      ['lithology', 'intervals', 'category'],
      ['gamma_api', 'samples', 'number'],
      ['azimuth_deg', 'samples', 'number'],
      ['inclination_deg', 'samples', 'number'],
    ]);
    expect(set.meta.map((m) => m.name)).toEqual(['operator', 'year', 'status']);
    const toNative = proj4('EPSG:4326', SYNTHETIC_PRJ).forward as (p: [number, number]) => number[];
    const grids = SURFACES.map((_, k) => parseZmap(readFileSync(gridPath(src, k), 'utf8')));
    const angled = set.holes.filter((h) => h.path);
    expect(angled.length).toBeGreaterThan(1);
    expect(angled.length).toBeLessThan(set.holes.length / 5);
    // One of them bends: vertical at first, so it has a station between its collar and its end.
    expect(angled.filter((h) => h.path!.length > 2)).toHaveLength(1);
    for (const hole of [...set.holes.slice(0, 5), ...angled]) {
      const [x, y] = toNative([hole.lon, hole.lat]);
      const f = hole.values.formation;
      grids.forEach((grid, k) => {
        const top = f.categories!.indexOf(`Layer ${k + 1}`);
        if (top < 0) return;
        const [east, north, down] = holeOffsetAt(hole, f.from[top]);
        // Depths are written to 0.1 ft, and the location to 1e-6 degrees.
        expect(hole.elevation! - down).toBeCloseTo(sampleGrid(grid, x + east, y + north)!.z, -1);
      });
    }
  });
});

describe('synthetic samples', () => {
  it('read back as points between the first and last surfaces, with channels', async () => {
    const { readDelimited } = await import('@data-exp-lab/tables');
    const { pointsFromTable } = await import('../../src/data/pointTable.ts');
    const files = SYNTHETIC_LAYOUT.data![0].files;
    const table = readDelimited(readFileSync(join(src, files[0]), 'utf8'));
    const { points, warnings } = pointsFromTable(table, {}, null);
    expect(warnings).toEqual([]);
    expect(points.elevations.length).toBeGreaterThan(1000);
    expect(points.channels!.map((c) => [c.name, c.type])).toEqual([
      ['Au_ppb', 'number'],
      ['Cu_ppm', 'number'],
      ['density_gcc', 'number'],
      ['lithology', 'category'],
    ]);
    const grids = SURFACES.map((_, k) => parseZmap(readFileSync(gridPath(src, k), 'utf8')));
    const { sampleGrid } = await import('@data-exp-lab/formats');
    for (let k = 0; k < 20; k++) {
      const [x, y, z] = [points.positions[3 * k] + points.origin[0], points.positions[3 * k + 1] + points.origin[1], points.elevations[k]];
      const top = sampleGrid(grids[0], x, y)!.z;
      const bottom = sampleGrid(grids[grids.length - 1], x, y)!.z;
      expect(z).toBeLessThanOrEqual(top + 0.1);
      expect(z).toBeGreaterThanOrEqual(bottom - 0.1);
    }
  });
});
