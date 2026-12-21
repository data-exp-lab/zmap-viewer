/**
 * Scene CRS transforms. The scene is drawn in the projected CRS of the dataset's `.prj`.
 * No DOM access, so a Web Worker can build its own transform from the `.prj` text and grid bytes.
 */
import { fromArrayBuffer } from 'geotiff';
import proj4 from 'proj4';
import type { Fetch } from '@data-exp-lab/core';

/** NOAA's public-domain NAD27 to NAD83 grid for the conterminous US. */
export const CONUS_GRID_URL = 'https://cdn.proj.org/us_noaa_conus.tif';

const CONUS_GRID_KEY = 'us_noaa_conus';

export type DatumStatus = 'exact' | 'approx-nad83' | 'grid-shift' | 'unknown-shift';

type Point = [number, number];

export interface SceneTransform {
  /** EPSG:3857 meters to scene units. Points that cannot be transformed become NaN. */
  toScene(x3857: number, y3857: number): Point;
  fromScene(x: number, y: number): Point;
  /** Scene units to WGS84 longitude and latitude, degrees. */
  sceneToLonLat(x: number, y: number): Point;
  lonLatToScene(lon: number, lat: number): Point;
  /** The batch variants overwrite the two arrays, which must have the same length. */
  toSceneBatch(xs: Float64Array, ys: Float64Array): void;
  fromSceneBatch(xs: Float64Array, ys: Float64Array): void;
  sceneToLonLatBatch(xs: Float64Array, ys: Float64Array): void;
  lonLatToSceneBatch(lons: Float64Array, lats: Float64Array): void;
  /** Scene horizontal unit in meters. */
  linearUnitMeters: number;
  datumStatus: DatumStatus;
  /** Set unless `datumStatus` is `'exact'`. */
  datumWarning?: string;
  /** The inputs of `createSceneTransform`, for building the same transform in a worker. */
  definition: { prjText: string; gridData?: ArrayBuffer };
}

export interface SceneTransformOptions {
  /** GeoTIFF bytes of the CONUS grid; used only if `datumFamily` is `'nad27'`. */
  gridData?: ArrayBuffer;
}

export type DatumFamily = 'wgs84' | 'towgs84' | 'nad83' | 'nad27' | 'unknown';

/**
 * Some exporters quote WKT names with `'`, which proj4's parser rejects. Only quotes next to
 * WKT delimiters are replaced, so an apostrophe inside a name survives.
 */
export function normalizeWkt(prjText: string): string {
  return prjText.trim().replace(/(?<=[[(,]\s*)'|'(?=\s*[\]),])/g, '"');
}

/** The name of a WKT definition's coordinate system (its PROJCS or GEOGCS), or '' when it has none. */
export function crsName(prjText: string): string {
  if (isProj4(prjText)) return /\+title=(\S+)/.exec(prjText)?.[1] ?? 'proj4 definition';
  return /^\s*(?:PROJCS|PROJCRS|GEOGCS|GEOGCRS|GEODCRS)\s*[[(]\s*["']([^"']*)["']/i.exec(prjText)?.[1] ?? '';
}

function datumName(prjText: string): string {
  return /\b(?:DATUM|ENSEMBLE|TRF)\s*[[(]\s*"([^"]*)"/i.exec(prjText)?.[1] ?? '';
}

/** Whether a CRS definition is a proj4 string (`+proj=...`), not WKT. */
export function isProj4(text: string): boolean {
  return /^\s*\+/.test(text);
}

function proj4Datum(text: string): DatumFamily {
  if (/\+towgs84=/i.test(text)) return 'towgs84';
  const datum = /\+datum=(\S+)/i.exec(text)?.[1].toLowerCase();
  if (datum === 'wgs84') return 'wgs84';
  if (datum === 'nad83') return 'nad83';
  if (datum === 'nad27') return 'nad27';
  return 'unknown';
}

/** Classifies the datum of a WKT definition, in either ESRI or OGC naming, or of a proj4 string. */
export function datumFamily(prjText: string): DatumFamily {
  if (isProj4(prjText)) return proj4Datum(prjText);
  prjText = normalizeWkt(prjText);
  if (/\bTOWGS84\s*[[(]/i.test(prjText)) return 'towgs84';
  const name = datumName(prjText)
    .toLowerCase()
    .replace(/^d_/, '')
    .replace(/[^a-z0-9]/g, '');
  if (/^(wgs(19)?84|worldgeodeticsystem1984(ensemble)?)$/.test(name)) return 'wgs84';
  // NAD83 realizations (HARN, 2011, ...) share the prefix.
  if (/^(nad(19)?83|northamerican(datum(of)?)?1983)/.test(name)) return 'nad83';
  // Exact only: suffixed NAD27 variants are Canadian adjustments the CONUS grid does not cover.
  if (/^(nad(19)?27|northamerican(datum(of)?)?1927)$/.test(name)) return 'nad27';
  return 'unknown';
}

async function registerGrid(data: ArrayBuffer): Promise<void> {
  const tiff = await fromArrayBuffer(data);
  // Under Node resolution proj4's typings see geotiff's CommonJS declarations and this module its
  // ESM ones: the same class, typed twice.
  await proj4.nadgrid(CONUS_GRID_KEY, tiff as unknown as Parameters<typeof proj4.nadgrid>[1]).ready;
}

function datumReport(family: DatumFamily, name: string, gridError?: string): Pick<SceneTransform, 'datumStatus' | 'datumWarning'> {
  switch (family) {
    case 'wgs84':
    case 'towgs84':
      return { datumStatus: 'exact' };
    case 'nad83':
      return { datumStatus: 'approx-nad83', datumWarning: 'NAD83 is treated as WGS84: positions may be off by about 1 m.' };
    case 'nad27':
      if (gridError === undefined) {
        return {
          datumStatus: 'grid-shift',
          datumWarning: 'NAD27 is shifted with the NOAA CONUS grid, treating NAD83 as WGS84: expect about 1 m error.',
        };
      }
      return {
        datumStatus: 'unknown-shift',
        datumWarning: `NAD27 grid shift not applied (${gridError}): positions may be off by tens of meters.`,
      };
    case 'unknown':
      return {
        datumStatus: 'unknown-shift',
        datumWarning: `No reliable shift to WGS84 for datum "${name || 'unnamed'}": positions may be off by tens or hundreds of meters.`,
      };
  }
}

function batch(fn: (a: number, b: number) => Point): (xs: Float64Array, ys: Float64Array) => void {
  return (xs, ys) => {
    if (xs.length !== ys.length) throw new Error(`coordinate arrays differ in length: ${xs.length} and ${ys.length}`);
    for (let i = 0; i < xs.length; i++) {
      const [x, y] = fn(xs[i], ys[i]);
      xs[i] = x;
      ys[i] = y;
    }
  };
}

/** proj4 throws on non-finite input, which a failed step before it produces. */
function guarded(fn: (p: Point) => Point): (a: number, b: number) => Point {
  return (a, b) => (Number.isFinite(a) && Number.isFinite(b) ? fn([a, b]) : [NaN, NaN]);
}

/** Builds the transform for the projected CRS defined by the WKT text of a `.prj` (or a proj4 string). */
export async function createSceneTransform(prjText: string, options: SceneTransformOptions = {}): Promise<SceneTransform> {
  const wkt = normalizeWkt(prjText);
  const scene = new proj4.Proj(wkt) as InstanceType<typeof proj4.Proj> & { projName?: string; to_meter?: number };
  if (scene.projName === 'longlat') throw new Error('The scene CRS must be projected, not geographic');

  const family = datumFamily(wkt);
  let gridError: string | undefined;
  if (family === 'nad27') {
    if (!options.gridData) {
      gridError = 'grid not loaded';
    } else {
      try {
        await registerGrid(options.gridData);
        // proj4 does not recognise every NAD27 name and never attaches grids to a WKT datum itself.
        scene.datum = new proj4.Proj(`+proj=longlat +ellps=clrk66 +nadgrids=${CONUS_GRID_KEY}`).datum;
      } catch (err) {
        gridError = `unreadable grid: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
  }

  const geographic = proj4(proj4.WGS84, scene);
  const mercator = proj4('EPSG:3857');

  const lonLatToScene = guarded((p) => geographic.forward(p));
  const sceneToLonLat = guarded((p) => geographic.inverse(p));
  const mercatorToLonLat = guarded((p) => mercator.inverse(p));
  const lonLatToMercator = guarded((p) => mercator.forward(p));
  const toScene = (x: number, y: number): Point => lonLatToScene(...mercatorToLonLat(x, y));
  const fromScene = (x: number, y: number): Point => lonLatToMercator(...sceneToLonLat(x, y));

  return {
    toScene,
    fromScene,
    sceneToLonLat,
    lonLatToScene,
    toSceneBatch: batch(toScene),
    fromSceneBatch: batch(fromScene),
    sceneToLonLatBatch: batch(sceneToLonLat),
    lonLatToSceneBatch: batch(lonLatToScene),
    linearUnitMeters: scene.to_meter ?? 1,
    definition: { prjText, gridData: options.gridData },
    ...datumReport(family, datumName(wkt), gridError),
  };
}

/** The transform for `prjText`, downloading the datum grid (from {@link CONUS_GRID_URL}) if its CRS needs one. */
export async function fetchSceneTransform(prjText: string, fetchFn: Fetch = fetch): Promise<SceneTransform> {
  if (datumFamily(prjText) !== 'nad27') return createSceneTransform(prjText);

  let gridData: ArrayBuffer | undefined;
  let fetchError = '';
  try {
    const res = await fetchFn(CONUS_GRID_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    gridData = await res.arrayBuffer();
  } catch (err) {
    fetchError = err instanceof Error ? err.message : String(err);
  }
  const transform = await createSceneTransform(prjText, { gridData });
  if (fetchError) transform.datumWarning += ` Failed to download ${CONUS_GRID_URL}: ${fetchError}`;
  return transform;
}
