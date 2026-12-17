import vtkLookupTable from '@kitware/vtk.js/Common/Core/LookupTable';
import vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import vtkColorMaps from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction/ColorMaps';

import { COLORMAPS, DEFAULT_COLORMAP, type ColormapName } from '../model/colormaps';

export { COLORMAPS, DEFAULT_COLORMAP, type ColormapName };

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

/** CSS gradient for a legend bar, `zmin` at the bottom (or left). */
export function cssGradient(lut: vtkColorTransferFunction, zmin: number, zmax: number, direction: 'to top' | 'to right' = 'to top'): string {
  const rgb = [0, 0, 0];
  const stops: string[] = [];
  for (let k = 0; k < LEGEND_STOPS; k++) {
    const t = k / (LEGEND_STOPS - 1);
    lut.getColor(zmin + t * (zmax - zmin), rgb);
    const [r, g, b] = rgb.map((c) => Math.round(c * 255));
    stops.push(`rgb(${r}, ${g}, ${b}) ${(t * 100).toFixed(1)}%`);
  }
  return `linear-gradient(${direction}, ${stops.join(', ')})`;
}

const IMAGE_LUT_COLORS = 1024;
const imageTables = new Map<ColormapName, number[][]>();

/** A preset as {@link IMAGE_LUT_COLORS} RGBA colors, 0–255: enough that a smooth field shows no steps. */
function imageTable(name: ColormapName): number[][] {
  let table = imageTables.get(name);
  if (!table) {
    const ctf = buildElevationLut(0, 1, name);
    const rgb = [0, 0, 0];
    table = Array.from({ length: IMAGE_LUT_COLORS }, (_, k) => {
      ctf.getColor(k / (IMAGE_LUT_COLORS - 1), rgb);
      return [...rgb.map((c) => Math.round(c * 255)), 255];
    });
    imageTables.set(name, table);
  }
  return table;
}

/**
 * Colors an image's values (single-band images drawn as meshes): the preset over `range`, values
 * past it clamped to its ends, and NaN (nodata, or tiles not loaded yet) transparent.
 */
export function buildImageLut(name: ColormapName, range: [number, number]): vtkLookupTable {
  const lut = vtkLookupTable.newInstance();
  lut.setNanColor([0, 0, 0, 0]);
  applyImageLut(lut, name, range);
  return lut;
}

export function applyImageLut(lut: vtkLookupTable, name: ColormapName, [lo, hi]: [number, number]): void {
  lut.setTable(imageTable(name));
  // A flat image still needs a range that is not empty.
  lut.setMappingRange(lo, hi > lo ? hi : lo + 1);
}
