import vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import vtkColorMaps from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction/ColorMaps';

const COLORMAP = 'Viridis (matplotlib)';
const LEGEND_STOPS = 16;

export function applyElevationRange(lut: vtkColorTransferFunction, zmin: number, zmax: number): void {
  lut.setMappingRange(zmin, zmax);
  lut.updateRange();
}

export function buildElevationLut(zmin: number, zmax: number): vtkColorTransferFunction {
  const lut = vtkColorTransferFunction.newInstance();
  const preset = vtkColorMaps.getPresetByName(COLORMAP);
  if (preset) lut.applyColorMap(preset);
  applyElevationRange(lut, zmin, zmax);
  return lut;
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
