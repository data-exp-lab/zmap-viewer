import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import proj4 from 'proj4';
import { PALETTE } from '../../src/data/palette.ts';
import type { ZmapGrid } from '@data-exp-lab/formats';
import { LAYOUT_FILE, type DatasetLayout } from '../surfaces.config.ts';
import { HOLE_FILES, makeSyntheticHoles } from './syntheticHoles.ts';
import { makeSyntheticSamples, SAMPLES_FILE } from './syntheticSamples.ts';
import { writeBandCog, writeBandGeoTiff, writeRgbCog, writeRgbGeoTiff } from './tiff.ts';

const SCHEMA_PATH = fileURLToPath(new URL('../../schemas/layout.schema.json', import.meta.url));

/** Contents of the synthetic dataset; written to its `layout.json`. */
export const SYNTHETIC_LAYOUT: DatasetLayout & { gridDir: string; prjPath: string } = {
  gridDir: 'grids',
  surfaces: PALETTE.map((color, k) => ({ id: `layer_${k + 1}_top`, label: `Layer ${k + 1} top`, file: `layer_${k + 1}_top`, color })),
  prjPath: 'projection/synthetic_tm.prj',
  images: [
    { id: 'synthetic_map', label: 'Synthetic map', file: 'images/synthetic_map.tif' },
    { id: 'synthetic_map_tiled', label: 'Synthetic map (tiled)', file: 'images/synthetic_map_tiled.tif' },
    { id: 'synthetic_anomaly', label: 'Synthetic anomaly', file: 'images/synthetic_anomaly.tif' },
    { id: 'synthetic_anomaly_tiled', label: 'Synthetic anomaly (tiled)', file: 'images/synthetic_anomaly_tiled.tif' },
  ],
  holes: [{ id: 'synthetic_holes', label: 'Synthetic holes', files: [HOLE_FILES.collars, HOLE_FILES.lithology, HOLE_FILES.gamma, HOLE_FILES.survey] }],
  data: [{ id: 'synthetic_samples', label: 'Synthetic samples', type: 'point-table', files: [SAMPLES_FILE] }],
};

/** Pixel sizes of the synthetic images, degrees: one small enough to read whole, one large and tiled. */
const IMAGE_RES_DEG = 0.001;
const TILED_IMAGE_RES_DEG = 0.0001;

/**
 * The synthetic image in WGS84 lon/lat over `box` ([west, south, east, north]), so placing it
 * exercises a CRS other than the scene's: a color ramp (red east, green north), a graticule every
 * 0.1° (and every 0.01° where pixels are small enough to show it), a ring around `mark`, and a
 * magenta top-left and yellow top-right corner to show its orientation.
 */
export function syntheticImagePixels(box: [number, number, number, number], mark: [number, number], res: number): { width: number; height: number; rgb: Uint8Array } {
  const [west, south, east, north] = box;
  const width = Math.round((east - west) / res);
  const height = Math.round((north - south) / res);
  const rgb = new Uint8Array(width * height * 3);
  const near = (v: number, step: number, tol: number): boolean => Math.abs(v / step - Math.round(v / step)) * step < tol;
  const fine = res <= 0.0005;
  // Per column and per row: 2 on a 0.1° line, 1 on a fine one.
  const line = (v: number): number => (near(v, 0.1, res) ? 2 : fine && near(v, 0.01, res / 2) ? 1 : 0);
  const colLine = Uint8Array.from({ length: width }, (_, col) => line(west + (col + 0.5) * res));
  const corner = Math.max(4, Math.round(0.04 / res));
  const ringTol = Math.max(1.5 * res, 0.0003);
  const ringReach = 0.05 + ringTol;
  for (let row = 0; row < height; row++) {
    const lat = north - (row + 0.5) * res;
    const coslat = Math.cos((lat * Math.PI) / 180);
    const rowLine = line(lat);
    const g = Math.round((255 * (height - row)) / height);
    const nearRing = Math.abs(lat - mark[1]) <= ringReach;
    for (let col = 0; col < width; col++) {
      const o = (row * width + col) * 3;
      const l = Math.max(rowLine, colLine[col]);
      if (l === 2) {
        rgb[o] = rgb[o + 1] = rgb[o + 2] = 255;
      } else if (l === 1) {
        rgb[o] = rgb[o + 1] = rgb[o + 2] = 210;
      } else {
        rgb[o] = Math.round((255 * col) / width);
        rgb[o + 1] = g;
        rgb[o + 2] = 140;
      }
      if (nearRing) {
        const dx = (west + (col + 0.5) * res - mark[0]) * coslat;
        if (Math.abs(dx) <= ringReach && Math.abs(Math.hypot(dx, lat - mark[1]) - 0.05) < ringTol) {
          rgb[o] = 220;
          rgb[o + 1] = 30;
          rgb[o + 2] = 30;
        }
      }
      if (row < corner && (col < corner || col >= width - corner)) {
        const left = col < corner;
        rgb[o] = left ? 230 : 240;
        rgb[o + 1] = left ? 0 : 220;
        rgb[o + 2] = left ? 230 : 0;
      }
    }
  }
  return { width, height, rgb };
}

/** The synthetic image as one uncompressed strip, small enough to read whole. */
export function makeSyntheticImage(box: [number, number, number, number], mark: [number, number], res = IMAGE_RES_DEG): Uint8Array {
  return writeRgbGeoTiff({ ...syntheticImagePixels(box, mark, res), resolution: res, west: box[0], north: box[3] });
}

/** The synthetic image as a Cloud-Optimized GeoTIFF, larger than one texture at the default size. */
export function makeSyntheticCog(box: [number, number, number, number], mark: [number, number], res = TILED_IMAGE_RES_DEG): Uint8Array {
  return writeRgbCog({ ...syntheticImagePixels(box, mark, res), resolution: res, west: box[0], north: box[3] });
}

/** Nodata of the int16 anomaly image. */
export const ANOMALY_NODATA = -32768;

/**
 * A single-band field over `box`, like a gravity anomaly in tenths of a milligal: a broad low over
 * `mark`, two highs and a gentle east-west gradient. The int16 version is empty (nodata) in its
 * south-west corner, so nodata shows; the float32 version is NaN there instead.
 */
export function syntheticAnomaly<T extends Int16Array | Float32Array>(
  box: [number, number, number, number],
  mark: [number, number],
  res: number,
  make: new (n: number) => T,
): { width: number; height: number; values: T } {
  const width = Math.round((box[2] - box[0]) / res);
  const height = Math.round((box[3] - box[1]) / res);
  const values = new make(width * height);
  const int = values instanceof Int16Array;
  const sx = (box[2] - box[0]) / 6;
  const highs = [
    [box[0] + 0.25 * (box[2] - box[0]), box[1] + 0.75 * (box[3] - box[1])],
    [box[0] + 0.8 * (box[2] - box[0]), box[1] + 0.3 * (box[3] - box[1])],
  ];
  // Each Gaussian is a column factor times a row factor, computed once each.
  const centers = [mark, ...highs];
  const amps = [-350, 220, 160];
  const fx = centers.map(([cx]) => Float64Array.from({ length: width }, (_, x) => Math.exp(-((box[0] + (x + 0.5) * res - cx) ** 2) / (2 * sx * sx))));
  const fy = centers.map(([, cy]) => Float64Array.from({ length: height }, (_, y) => Math.exp(-((box[3] - (y + 0.5) * res - cy) ** 2) / (2 * sx * sx))));
  for (let y = 0; y < height; y++) {
    const [a0, a1, a2] = [amps[0] * fy[0][y], amps[1] * fy[1][y], amps[2] * fy[2][y]];
    for (let x = 0; x < width; x++) {
      const k = y * width + x;
      if (x < width * 0.15 && y > height * 0.85) {
        values[k] = int ? ANOMALY_NODATA : NaN;
        continue;
      }
      const v = a0 * fx[0][x] + a1 * fx[1][x] + a2 * fx[2][x] + (60 * (x + 0.5)) / width;
      values[k] = int ? Math.round(v) : v / 10;
    }
  }
  return { width, height, values };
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
  /** Largest side of the tiled image, pixels (8192 by default); the whole-read image is at most 1024. */
  maxImageSize?: number;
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
  const mark = opts.depocenter ?? SCENE_DEPOCENTER;
  // Coarser than the default resolution where the grids are large, so the images stay bounded.
  const span = Math.max(box[2] - box[0], box[3] - box[1]);
  const maxSide = opts.maxImageSize ?? 8192;
  const images: Record<string, () => Uint8Array> = {
    synthetic_map: () => makeSyntheticImage(box, mark, Math.max(IMAGE_RES_DEG, span / Math.min(1024, maxSide))),
    synthetic_map_tiled: () => makeSyntheticCog(box, mark, Math.max(TILED_IMAGE_RES_DEG, span / maxSide)),
    synthetic_anomaly: () => {
      const res = Math.max(IMAGE_RES_DEG, span / Math.min(1024, maxSide));
      return writeBandGeoTiff({ ...syntheticAnomaly(box, mark, res, Float32Array), resolution: res, west: box[0], north: box[3] });
    },
    // Smooth, so a coarser pixel than the map's is enough.
    synthetic_anomaly_tiled: () => {
      const res = Math.max(2 * TILED_IMAGE_RES_DEG, span / maxSide);
      return writeBandCog({ ...syntheticAnomaly(box, mark, res, Int16Array), nodata: ANOMALY_NODATA, resolution: res, west: box[0], north: box[3] });
    },
  };
  for (const im of layout.images ?? []) {
    const path = join(outDir, im.file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, images[im.id]());
  }

  // A 14 × 12 lattice: about a hundred holes fall where every formation is present.
  const holes = makeSyntheticHoles(grids, toLonLat as (xy: [number, number]) => number[], 14, 12);
  for (const [key, file] of Object.entries(HOLE_FILES) as [keyof typeof HOLE_FILES, string][]) {
    mkdirSync(dirname(join(outDir, file)), { recursive: true });
    writeFileSync(join(outDir, file), holes.files[key]);
  }
  mkdirSync(dirname(join(outDir, SAMPLES_FILE)), { recursive: true });
  writeFileSync(join(outDir, SAMPLES_FILE), makeSyntheticSamples(grids).text);

  return summary;
}
