/** vtk.js preset names offered for elevation coloring; the first is the default. */
export const COLORMAPS = [
  'Viridis (matplotlib)',
  'Inferno (matplotlib)',
  'Plasma (matplotlib)',
  'Magma (matplotlib)',
  'gist_earth',
  'Cool to Warm',
  'Rainbow Desaturated',
  'Grayscale',
] as const;
export type ColormapName = (typeof COLORMAPS)[number];
export const DEFAULT_COLORMAP: ColormapName = COLORMAPS[0];
