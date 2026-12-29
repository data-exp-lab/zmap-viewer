import { describe, expect, it } from 'vitest';
import { horizontalUnit, scaleBarSpec } from '../scaleBar.ts';
import { ScaleBarLayer } from './scaleBarLayer.ts';

describe('ScaleBarLayer', () => {
  const spec = scaleBarSpec([0, 8000, 0, 8000, -900, 0], [100, 200], horizontalUnit(1));

  it('shows only when visible and given a bar, standing at its top under vertical exaggeration', () => {
    const bar = new ScaleBarLayer();
    bar.setVisible(true);
    expect(bar.visible).toBe(false);
    bar.setSpec(spec);
    expect(bar.visible).toBe(true);
    bar.setZScale(10);
    for (const a of bar.actors) {
      expect(a.getPosition()).toEqual([100, 200, spec.top * 10]);
      expect(a.getScale()).toEqual([1, 1, 10]);
      expect(a.getPickable()).toBe(false);
    }
    const data = bar.actors[1].getMapper()!.getInputData();
    expect(data.getCellData().getScalars().getNumberOfTuples()).toBe(data.getNumberOfCells());
    bar.setVisible(false);
    expect(bar.visible).toBe(false);
    bar.setSpec(null);
    bar.setVisible(true);
    expect(bar.visible).toBe(false);
    bar.dispose();
  });
});
