import vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import vtkColorMaps from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction/ColorMaps';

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

const LEGEND_STOPS = 16;

export function applyElevationRange(lut: vtkColorTransferFunction, zmin: number, zmax: number): void {
  lut.setMappingRange(zmin, zmax);
  lut.updateRange();
}

/** Replaces the LUT's colors with a preset, keeping its mapping range. */
export function applyColormap(lut: vtkColorTransferFunction, name: ColormapName): void {
  const [zmin, zmax] = lut.getMappingRange();
  const preset = vtkColorMaps.getPresetByName(name);
  if (preset) lut.applyColorMap(preset);
  if (zmax > zmin) applyElevationRange(lut, zmin, zmax);
}

export function buildElevationLut(zmin: number, zmax: number, colormap: ColormapName = DEFAULT_COLORMAP): vtkColorTransferFunction {
  const lut = vtkColorTransferFunction.newInstance();
  const preset = vtkColorMaps.getPresetByName(colormap);
  if (preset) lut.applyColorMap(preset);
  applyElevationRange(lut, zmin, zmax);
  return lut;
}

/** The smallest range covering every given range, or null if there are none. */
export function unionRange(ranges: readonly ([number, number] | null)[]): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const r of ranges) {
    if (!r) continue;
    lo = Math.min(lo, r[0]);
    hi = Math.max(hi, r[1]);
  }
  return lo <= hi ? [lo, hi] : null;
}

export function formatFeet(z: number): string {
  return `${Math.round(z).toLocaleString()} ft`;
}

/** CSS gradient for a vertical legend bar, `zmin` at the bottom. */
export function cssGradient(lut: vtkColorTransferFunction, zmin: number, zmax: number): string {
  const rgb = [0, 0, 0];
  const stops: string[] = [];
  for (let k = 0; k < LEGEND_STOPS; k++) {
    const t = k / (LEGEND_STOPS - 1);
    lut.getColor(zmin + t * (zmax - zmin), rgb);
    const [r, g, b] = rgb.map((c) => Math.round(c * 255));
    stops.push(`rgb(${r}, ${g}, ${b}) ${(t * 100).toFixed(1)}%`);
  }
  return `linear-gradient(to top, ${stops.join(', ')})`;
}
