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

export const HOLE_SCHEMAS: readonly HoleSchema[] = [ISGS_GEOSTORM];
