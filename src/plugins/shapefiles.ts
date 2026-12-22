import { shapefileMeshType } from '../data/shapefileMesh';
import { shapefilePointsType } from '../data/shapefilePoints';
import type { ViewerPlugin } from './types';

/** ESRI shapefiles as published: points and multipatch surfaces, as point and mesh layers that can be colored by any attribute. */
export const shapefilesPlugin: ViewerPlugin = {
  id: 'shapefiles',
  title: 'Shapefiles',
  description: 'Reads ESRI shapefiles (layout.json data entries of type shapefile-points and shapefile-mesh).',
  builtin: true,
  dataTypes: [shapefilePointsType, shapefileMeshType],
};
