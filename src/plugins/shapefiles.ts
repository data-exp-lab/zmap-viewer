import { shapefilePointsType } from '../data/shapefilePoints';
import type { ViewerPlugin } from './types';

/** ESRI shapefiles as published: points, drawn as point layers that can be colored by any attribute. */
export const shapefilesPlugin: ViewerPlugin = {
  id: 'shapefiles',
  title: 'Shapefiles',
  description: 'Reads ESRI point shapefiles (layout.json data entries of type shapefile-points).',
  builtin: true,
  dataTypes: [shapefilePointsType],
};
