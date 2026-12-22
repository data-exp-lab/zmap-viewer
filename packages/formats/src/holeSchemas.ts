/**
 * Hole table layouts the viewer recognises without a plugin. A layout names its schema by id
 * (`holes[].schema`), or the viewer finds one from the tables' column names.
 */
import type { HoleSchema } from './holes.ts';

/**
 * The Illinois State Geological Survey's borehole tables, as exported from its GEOSTORM database:
 * either one table with the collar on every row, or a header (collar) table and a lithology
 * table, joined by API number. Depths `fmtop` and `fmbase` are feet below the collar; `_m`
 * columns repeat them in metres. `INTERPRETED` is the standardised description.
 */
export const ISGS_GEOSTORM: HoleSchema = {
  id: 'isgs-geostorm',
  title: 'ISGS GEOSTORM boreholes',
  description: 'Collar (header) and lithology tables joined by API number, or one combined table; depths in feet, positions in UTM.',
  columns: {
    hole: ['api'],
    x: ['utm_x'],
    y: ['utm_y'],
    elevation: ['elev_ft'],
    from: ['fmtop'],
    to: ['fmbase'],
    totalDepth: ['td'],
  },
  ignore: ['fmtop_m', 'fmbase_m', 'elev_m'],
  unit: 'ft',
  // NAD83 / UTM zone 16N, which covers most of Illinois; a layout's `crs` overrides it.
  crs: 'EPSG:26916',
  preferred: ['INTERPRETED', 'LITHOLOGY'],
  recognize: [
    ['api', 'fmtop', 'fmbase'],
    ['api', 'utm_x', 'utm_y'],
  ],
};

/**
 * Core intervals of angled boreholes as ArcGIS exports them to a shapefile's dBASE table, which
 * cuts names to 10 characters. Every row has the collar, and 0 inclination is straight down (other
 * angles are negative below horizontal). The endpoint columns (`X1` to `Z2`) are ignored in favour
 * of the angles.
 */
export const ARCGIS_CORE_INTERVALS: HoleSchema = {
  id: 'arcgis-core-intervals',
  title: 'Angled core intervals (ArcGIS)',
  description: 'One table of intervals with collar, azimuth and inclination (0 is straight down); feet.',
  columns: {
    hole: ['HoleID'],
    from: ['FromFt'],
    to: ['ToFt'],
    azimuth: ['Azimuth'],
    inclination: ['Inclinatio'],
    elevation: ['TopElevati'],
    x: ['Easting'],
    y: ['Northing'],
  },
  ignore: ['ORIG_FID', 'index', 'X1', 'Y1', 'Z1', 'X2', 'Y2', 'Z2', 'dMD', 'dX', 'dY', 'dZ', 'BUFF_DIST', 'BUFF_QUAL', 'Borehole_W'],
  unit: 'ft',
  verticalInclination: 0,
  preferred: ['Descriptio'],
  recognize: [['HoleID', 'FromFt', 'ToFt', 'Inclinatio']],
};

export const HOLE_SCHEMAS: readonly HoleSchema[] = [ISGS_GEOSTORM, ARCGIS_CORE_INTERVALS];
