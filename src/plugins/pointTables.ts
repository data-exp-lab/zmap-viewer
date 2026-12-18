import { pointTableType } from '../data/pointTable';
import type { ViewerPlugin } from './types';

/** Tables of points with measurements (CSV, TSV), drawn as point layers that can be colored by any column. */
export const pointTablesPlugin: ViewerPlugin = {
  id: 'point-tables',
  title: 'Point tables',
  description: 'Reads delimited text with one point per row (layout.json data entries of type point-table).',
  builtin: true,
  dataTypes: [pointTableType],
};
