import type { vtkColorTransferFunction } from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import type { Vec3 } from '@data-exp-lab/core';

/**
 * Surfaces are colored through a 1-D texture sampled over their own elevation range, so a
 * change of colormap, color range or coloring mode rewrites this many texels instead of
 * mapping every node through the lookup table on the CPU and rebuilding the vertex buffers.
 */
export const COLOR_TEXELS = 1024;

/** Texture coordinates (s, t) per node: `zmin` and `zmax` land on the centers of the first and last texel. */
export function elevationTCoords(
  elevations: ArrayLike<number>,
  zmin: number,
  zmax: number,
  texels = COLOR_TEXELS,
): Float32Array {
  const out = new Float32Array(elevations.length * 2);
  const width = zmax > zmin ? zmax - zmin : 0;
  const first = 0.5 / texels;
  const span = (texels - 1) / texels;
  for (let k = 0; k < elevations.length; k++) {
    const t = width > 0 ? Math.min(1, Math.max(0, (elevations[k] - zmin) / width)) : 0;
    out[2 * k] = first + t * span;
    out[2 * k + 1] = 0.5;
  }
  return out;
}

/**
 * Fills `out` (RGB bytes, one texel per 3 entries) with `lut` sampled evenly from `zmin` to `zmax`,
 * or with `unit` everywhere when `lut` is null. Rounding matches vtk.js's own scalar mapping.
 */
export function fillColorTexels(
  out: Uint8Array,
  lut: vtkColorTransferFunction | null,
  unit: Vec3,
  zmin: number,
  zmax: number,
): void {
  const texels = out.length / 3;
  if (!lut) {
    const bytes = unit.map((c) => Math.floor(c * 255 + 0.5));
    for (let i = 0; i < texels; i++) out.set(bytes, 3 * i);
    return;
  }
  const table: number[] = [];
  if (zmax > zmin) lut.getTable(zmin, zmax, texels, table);
  else lut.getTable(zmin, zmin, 1, table);
  for (let i = 0; i < texels; i++) {
    const src = zmax > zmin ? 3 * i : 0;
    out[3 * i] = Math.floor(table[src] * 255 + 0.5);
    out[3 * i + 1] = Math.floor(table[src + 1] * 255 + 0.5);
    out[3 * i + 2] = Math.floor(table[src + 2] * 255 + 0.5);
  }
}
