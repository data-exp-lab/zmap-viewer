import { describe, expect, it } from 'vitest';
import vtkColorMaps from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction/ColorMaps';
import { COLORMAPS, unionRange } from './colorMap';

describe('COLORMAPS', () => {
  it('names vtk.js presets', () => {
    for (const name of COLORMAPS) expect(vtkColorMaps.getPresetByName(name), name).toBeTruthy();
  });
});

describe('unionRange', () => {
  it('covers every range and skips nulls', () => {
    expect(unionRange([[10, 20], null, [-5, 12]])).toEqual([-5, 20]);
  });

  it('is null without ranges', () => {
    expect(unionRange([])).toBeNull();
    expect(unionRange([null, null])).toBeNull();
  });
});
