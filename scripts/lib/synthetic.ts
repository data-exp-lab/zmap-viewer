import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import proj4 from 'proj4';
import { PALETTE } from '../../src/data/palette.ts';
import type { ZmapGrid } from '../../src/data/zmap.ts';
import { LAYOUT_FILE, type DatasetLayout } from '../surfaces.config.ts';
import { writeRgbGeoTiff } from './tiff.ts';

const SCHEMA_PATH = fileURLToPath(new URL('../../schemas/layout.schema.json', import.meta.url));

/** Contents of the synthetic dataset; written to its `layout.json`. */
export const SYNTHETIC_LAYOUT: DatasetLayout = {
  gridDir: 'grids',
  surfaces: PALETTE.map((color, k) => ({ id: `layer_${k + 1}_top`, label: `Layer ${k + 1} top`, file: `layer_${k + 1}_top`, color })),
  prjPath: 'projection/synthetic_tm.prj',
  images: [{ id: 'synthetic_map', label: 'Synthetic map', file: 'images/synthetic_map.tif' }],
};

/** Pixel size of the synthetic image, degrees. */
const IMAGE_RES_DEG = 0.001;

/**
 * An RGB GeoTIFF in WGS84 lon/lat over `box` ([west, south, east, north]), so placing it exercises
 * a CRS other than the scene's: a color ramp (red east, green north), a graticule every 0.1°, a
 * ring around `mark`, and a magenta top-left and yellow top-right corner to show its orientation.
 */
export function makeSyntheticImage(box: [number, number, number, number], mark: [number, number]): Uint8Array {
  const [west, south, east, north] = box;
  const width = Math.round((east - west) / IMAGE_RES_DEG);
  const height = Math.round((north - south) / IMAGE_RES_DEG);
  const rgb = new Uint8Array(width * height * 3);
  const near = (v: number, step: number, tol: number): boolean => Math.abs(v / step - Math.round(v / step)) * step < tol;
  for (let row = 0; row < height; row++) {
    const lat = north - (row + 0.5) * IMAGE_RES_DEG;
    for (let col = 0; col < width; col++) {
      const lon = west + (col + 0.5) * IMAGE_RES_DEG;
      let c: number[] = [Math.round((255 * col) / width), Math.round((255 * (height - row)) / height), 140];
      if (near(lon, 0.1, IMAGE_RES_DEG) || near(lat, 0.1, IMAGE_RES_DEG)) c = [255, 255, 255];
      const r = Math.hypot((lon - mark[0]) * Math.cos((lat * Math.PI) / 180), lat - mark[1]);
      if (Math.abs(r - 0.05) < 1.5 * IMAGE_RES_DEG) c = [220, 30, 30];
      if (row < 40 && col < 40) c = [230, 0, 230];
      if (row < 40 && col >= width - 40) c = [240, 220, 0];
      rgb.set(c, (row * width + col) * 3);
    }
  }
  return writeRgbGeoTiff({ width, height, rgb, resolution: IMAGE_RES_DEG, west, north });
}

const SYNTHETIC_CRS_NAME = 'Synthetic_Transverse_Mercator';

/** Default grid centre, [lon, lat] in degrees. */
export const SCENE_CENTER: [number, number] = [-88.3, 39.3];
/** Default deepest point of the synthetic bowl, [lon, lat] in degrees. */
export const SCENE_DEPOCENTER: [number, number] = [-88.4, 39.15];

/** An invented CRS: WGS84 transverse Mercator in US feet, centred on the grid. */
export const SYNTHETIC_PRJ =
  `PROJCS["${SYNTHETIC_CRS_NAME}",` +
  'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],' +
  'PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],' +
  'PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",0.0],PARAMETER["False_Northing",0.0],' +
  `PARAMETER["Central_Meridian",${SCENE_CENTER[0]}],PARAMETER["Scale_Factor",1.0],` +
  `PARAMETER["Latitude_Of_Origin",${SCENE_CENTER[1]}],` +
  'UNIT["Foot_US",0.3048006096012192]]';

/** Small enough that the whole grid, about 72 × 86 km, lies inside Illinois. */
export const DEFAULT_SPACING_FT = 3000;

const ZMAP_NULL = 1e31;
const ZMAP_NULL_TEXT = '0.1000000E+31';
const ZMAP_FIELD_WIDTH = 15;
const ZMAP_PER_LINE = 5;

export interface SyntheticOptions {
  nx?: number;
  ny?: number;
  /** Node spacing, ft (same in x and y). */
  spacing?: number;
  /** Grid centre, [lon, lat] in degrees. */
  center?: [number, number];
  /** Deepest point of the basin bowl, [lon, lat] in degrees. */
  depocenter?: [number, number];
}

export interface SyntheticSummary {
  grids: Record<string, { nx: number; ny: number; xmin: number; ymin: number; dx: number; dy: number; zmin: number; zmax: number; nullCount: number }>;
}

/** Highest elevation (ft) of any default synthetic surface: below the ground surface around {@link SCENE_CENTER}. */
export const SYNTHETIC_CEILING_FT = 300;

/** Per-surface offset (ft) and scale of the shared basin shape, shallowest first. */
const STACK: { offset: number; scale: number }[] = [
  { offset: 100, scale: 0.55 },
  { offset: -100, scale: 0.6 },
  { offset: -500, scale: 0.75 },
  { offset: -900, scale: 1.0 },
  { offset: -1400, scale: 1.08 },
  { offset: -2200, scale: 1.2 },
  { offset: -3200, scale: 1.3 },
  { offset: -4500, scale: 1.4 },
];

/** Invented, deterministic geology: an off-centre bowl, tilted, inside a lobed elliptical boundary. */
/** `center` and `depocenter` are native x, y in ft. */
function makeGrids(nx: number, ny: number, spacing: number, center: number[], depocenter: number[]): ZmapGrid[] {
  const xmin = Math.round((center[0] - ((nx - 1) * spacing) / 2) / 1000) * 1000;
  const ymin = Math.round((center[1] - ((ny - 1) * spacing) / 2) / 1000) * 1000;
  const xmax = xmin + (nx - 1) * spacing;
  const ymax = ymin + (ny - 1) * spacing;
  const xc = (xmin + xmax) / 2;
  const yc = (ymin + ymax) / 2;
  const hx = (xmax - xmin) / 2;
  const hy = (ymax - ymin) / 2;

  const inside = (x: number, y: number): boolean => {
    const u = (x - xc) / (0.92 * hx);
    const v = (y - yc) / (0.9 * hy);
    const theta = Math.atan2(v, u);
    return Math.hypot(u, v) <= 1 + 0.08 * Math.sin(3 * theta + 0.5);
  };
  const shape = (x: number, y: number): number => {
    const u = (x - depocenter[0]) / (0.65 * hx);
    const v = (y - depocenter[1]) / (0.6 * hy);
    const bowl = Math.exp(-(u * u + v * v));
    const tilt = 0.0006 * (x - xc) - 0.0003 * (y - yc);
    return -2500 * bowl + tilt;
  };

  const grids: ZmapGrid[] = [];
  let above: Float32Array | undefined;
  for (let k = 0; k < STACK.length; k++) {
    const { offset, scale } = STACK[k];
    const values = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) {
      const y = ymin + j * spacing;
      for (let i = 0; i < nx; i++) {
        const x = xmin + i * spacing;
        const idx = j * nx + i;
        if (!inside(x, y)) {
          values[idx] = NaN;
          continue;
        }
        const ripple = 40 * Math.sin(x / 90000 + k) * Math.cos(y / 70000 - k);
        let z = offset + scale * shape(x, y) + ripple;
        if (above) z = Math.min(z, above[idx] - 50);
        values[idx] = Number(z.toFixed(4));
      }
    }
    grids.push({
      name: `SYNTHETIC ${SYNTHETIC_LAYOUT.surfaces[k].file}`,
      fieldWidth: ZMAP_FIELD_WIDTH,
      nullValue: ZMAP_NULL,
      nx,
      ny,
      xmin,
      xmax,
      ymin,
      ymax,
      dx: spacing,
      dy: spacing,
      values,
    });
    above = values;
  }
  return grids;
}

export function formatZmap(grid: ZmapGrid): string {
  const tokens: string[] = [];
  for (let i = 0; i < grid.nx; i++) {
    for (let j = grid.ny - 1; j >= 0; j--) {
      const v = grid.values[j * grid.nx + i];
      tokens.push(Number.isNaN(v) ? ZMAP_NULL_TEXT : v.toFixed(4));
    }
  }
  const lines = [
    '!',
    '! SYNTHETIC test grid generated by scripts/make-synthetic.ts; not real data.',
    '!',
    `@${grid.name}, GRID, ${ZMAP_PER_LINE}`,
    `        ${ZMAP_FIELD_WIDTH}, ${ZMAP_NULL_TEXT},    , 4, 1`,
    `        ${grid.ny}, ${grid.nx}, ${grid.xmin.toFixed(1)}, ${grid.xmax.toFixed(1)}, ${grid.ymin.toFixed(1)}, ${grid.ymax.toFixed(1)}`,
    '        0.0, 0.0, 0.0',
    '@',
  ];
  for (let t = 0; t < tokens.length; t += ZMAP_PER_LINE) {
    lines.push(tokens.slice(t, t + ZMAP_PER_LINE).map((s) => s.padStart(ZMAP_FIELD_WIDTH)).join(''));
  }
  return lines.join('\n') + '\n';
}

/**
 * Writes a synthetic dataset into `outDir`: the 8 ZMAP grids, the projection file, an image and
 * `layout.json` naming them. Output depends only on the options.
 */
export function makeSynthetic(outDir: string, opts: SyntheticOptions = {}): SyntheticSummary {
  const nx = opts.nx ?? 80;
  const ny = opts.ny ?? 95;
  const spacing = opts.spacing ?? DEFAULT_SPACING_FT;

  const projection = proj4('EPSG:4326', SYNTHETIC_PRJ);
  const toNative = projection.forward as (lonLat: [number, number]) => number[];
  const grids = makeGrids(nx, ny, spacing, toNative(opts.center ?? SCENE_CENTER), toNative(opts.depocenter ?? SCENE_DEPOCENTER));
  const summary: SyntheticSummary = { grids: {} };

  const layout = SYNTHETIC_LAYOUT;
  mkdirSync(outDir, { recursive: true });
  const schemaPath = relative(outDir, SCHEMA_PATH).split(sep).join('/');
  writeFileSync(join(outDir, LAYOUT_FILE), JSON.stringify({ $schema: schemaPath, ...layout }, null, 2) + '\n');

  mkdirSync(join(outDir, layout.gridDir), { recursive: true });
  layout.surfaces.forEach((s, k) => {
    const g = grids[k];
    writeFileSync(join(outDir, layout.gridDir, s.file), formatZmap(g));
    let zmin = Infinity;
    let zmax = -Infinity;
    let nullCount = 0;
    for (const v of g.values) {
      if (Number.isNaN(v)) nullCount++;
      else {
        zmin = Math.min(zmin, v);
        zmax = Math.max(zmax, v);
      }
    }
    summary.grids[s.id] = { nx, ny, xmin: g.xmin, ymin: g.ymin, dx: g.dx, dy: g.dy, zmin, zmax, nullCount };
  });

  const prjPath = join(outDir, layout.prjPath);
  mkdirSync(dirname(prjPath), { recursive: true });
  writeFileSync(prjPath, SYNTHETIC_PRJ + '\n');

  // The image covers the middle 80% of the grids, so its edges show on the surfaces.
  const g = grids[0];
  const toLonLat = projection.inverse as (xy: [number, number]) => number[];
  const corners = [
    [g.xmin, g.ymin],
    [g.xmin + (g.nx - 1) * g.dx, g.ymin],
    [g.xmin, g.ymin + (g.ny - 1) * g.dy],
    [g.xmin + (g.nx - 1) * g.dx, g.ymin + (g.ny - 1) * g.dy],
  ].map(([x, y]) => toLonLat([x, y]));
  const round = (v: number): number => Math.round(v / IMAGE_RES_DEG) * IMAGE_RES_DEG;
  const [w, e] = [Math.max(corners[0][0], corners[2][0]), Math.min(corners[1][0], corners[3][0])];
  const [so, no] = [Math.max(corners[0][1], corners[1][1]), Math.min(corners[2][1], corners[3][1])];
  const box: [number, number, number, number] = [round(w + 0.1 * (e - w)), round(so + 0.1 * (no - so)), round(e - 0.1 * (e - w)), round(no - 0.1 * (no - so))];
  for (const im of layout.images ?? []) {
    const path = join(outDir, im.file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, makeSyntheticImage(box, opts.depocenter ?? SCENE_DEPOCENTER));
  }

  return summary;
}
