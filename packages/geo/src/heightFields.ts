/**
 * Surfaces from grid files in any format the viewer reads (ZMAP, ESRI ASCII, Surfer, GeoTIFF),
 * kept as the file has them: the values are not resampled and the grid is not reprojected. A
 * file's CRS is only compared with the scene's, and its vertical unit is reported for the caller
 * to convert to feet.
 */
import { gridReader, type RegularGrid } from '@data-exp-lab/formats';
import { fromArrayBuffer } from 'geotiff';
import proj4, { type Converter } from 'proj4';
import { crsDefinition } from './projector.ts';
import { isNorthUp, rasterToGrid, type GeoRaster } from './raster.ts';
import { readGeoTiff } from './geotiff.ts';

export type VerticalUnit = 'ft' | 'm';

/** Every grid format a surface can name: the formats package's text and binary grids, and GeoTIFF. */
export const SURFACE_FORMATS = ['zmap', 'esri-ascii', 'surfer', 'geotiff'] as const;

export interface HeightFieldFile {
  grid: RegularGrid;
  /** The file's own CRS (`EPSG:<code>`), when it says; a `.prj` beside it or the layout can also say. */
  crs?: string;
  /** The vertical unit the file states (GeoTIFF's VerticalUnitsGeoKey); undefined when it does not. */
  unit?: VerticalUnit;
  /** GeoTIFF bands; more than two is a colour image, not a height field. */
  bands?: number;
}

/** GeoTIFF unit codes: metre, foot, US survey foot. */
const UNIT_CODES: Record<number, VerticalUnit> = { 9001: 'm', 9002: 'ft', 9003: 'ft' };

/** The first band of a GeoTIFF as a height field, nodes at pixel centers. */
export async function readGeoTiffHeightField(bytes: ArrayBuffer): Promise<HeightFieldFile> {
  const raster: GeoRaster = await readGeoTiff(bytes);
  if (!isNorthUp(raster.transform)) throw new Error('the GeoTIFF is rotated or not north-up; only north-up height fields are read');
  const image = await (await fromArrayBuffer(bytes)).getImage();
  const keys = (image.getGeoKeys() ?? {}) as Record<string, unknown>;
  // Some writers state no vertical unit but give the projection's linear unit; heights are not
  // taken from it, as a grid in metres may hold elevations in feet.
  const code = keys.VerticalUnitsGeoKey;
  const unit = typeof code === 'number' ? UNIT_CODES[code] : undefined;
  // Signed integers whose nodata is unstated, or stated out of the type's range (ArcGIS writes a
  // float's 3.4e38 into int16 files): the type's minimum (-32768 for int16) marks empty cells, as
  // GDAL and ArcGIS write them; it is never an elevation.
  let nodata = raster.nodata;
  if (image.getSampleFormat(0) === 2) {
    const min = -(2 ** (image.getBitsPerSample(0) - 1));
    if (nodata === null || !(nodata >= min && nodata <= -min - 1)) nodata = min;
  }
  return {
    grid: rasterToGrid({ ...raster, nodata }),
    ...(raster.crs.epsg !== undefined ? { crs: `EPSG:${raster.crs.epsg}` } : raster.crs.wkt ? { crs: raster.crs.wkt } : {}),
    ...(unit ? { unit } : {}),
    bands: raster.bands.length,
  };
}

/** A grid file in `format` (one of {@link SURFACE_FORMATS}). */
export async function readHeightField(bytes: ArrayBuffer, format: string | undefined, name: string): Promise<HeightFieldFile> {
  if (format === 'geotiff') return readGeoTiffHeightField(bytes);
  return { grid: await gridReader(format).read(bytes, { name }) };
}

/** The unit the surface is in: the layout's, else the file's, else feet for ZMAP and metres for the rest. */
export function surfaceUnit(format: string | undefined, file: VerticalUnit | undefined, given: VerticalUnit | undefined): VerticalUnit {
  return given ?? file ?? ((format ?? 'zmap') === 'zmap' ? 'ft' : 'm');
}

/** The grid with elevations in feet; the same grid when they already are. */
export function inFeet(grid: RegularGrid, unit: VerticalUnit): RegularGrid {
  if (unit === 'ft') return grid;
  const values = new Float32Array(grid.values.length);
  for (let k = 0; k < values.length; k++) values[k] = grid.values[k] / 0.3048;
  return { ...grid, values };
}

/**
 * Whether `crs` (EPSG code, proj4 or WKT) and the scene's definition are the same coordinates
 * over `box` ([xmin, xmax, ymin, ymax] in `crs`): its corners and center map to themselves within
 * `tolerance` (in the CRS's units). An ESRI and an OGC WKT of one CRS are the same.
 */
export function sameCoordinates(crs: string, sceneDefinition: string, box: [number, number, number, number], tolerance: number): boolean {
  const a = epsgOf(crs);
  if (a !== null && a === epsgOf(sceneDefinition)) return true;
  let convert: Converter;
  try {
    convert = proj4(crsDefinition(crs), sceneDefinition);
  } catch {
    return false;
  }
  const [x0, x1, y0, y1] = box;
  const points: [number, number][] = [[x0, y0], [x1, y0], [x0, y1], [x1, y1], [(x0 + x1) / 2, (y0 + y1) / 2]];
  return points.every(([x, y]) => {
    try {
      const [u, v] = convert.forward([x, y]);
      return Math.abs(u - x) <= tolerance && Math.abs(v - y) <= tolerance;
    } catch {
      return false;
    }
  });
}

/** The EPSG code a definition names for itself: `EPSG:<n>`, a proj4 `+title=EPSG:<n>`, or WKT's outermost AUTHORITY or ID. */
export function epsgOf(definition: string): number | null {
  const d = definition.trim();
  const m =
    /^EPSG:(\d+)$/i.exec(d) ??
    /\+title=EPSG:(\d+)/i.exec(d) ??
    /AUTHORITY\s*\[\s*"EPSG"\s*,\s*"?(\d+)"?\s*\]\s*\]\s*$/i.exec(d) ??
    /\bID\s*\[\s*"EPSG"\s*,\s*(\d+)\s*\]\s*\]\s*$/i.exec(d);
  return m ? Number(m[1]) : null;
}

/** The coordinate system text in a GDAL `.aux.xml` (its `<SRS>` element), or null. */
export function auxXmlCrs(text: string): string | null {
  const m = /<SRS\b[^>]*>([\s\S]*?)<\/SRS>/i.exec(text);
  if (!m) return null;
  const wkt = m[1]
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();
  return wkt || null;
}
