import { describe, expect, it } from 'vitest';
import vtkColorMaps from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction/ColorMaps';
import { COLORMAPS } from '../colormaps.ts';

describe('COLORMAPS', () => {
  it('names vtk.js presets', () => {
    for (const name of COLORMAPS) expect(vtkColorMaps.getPresetByName(name), name).toBeTruthy();
  });
});
