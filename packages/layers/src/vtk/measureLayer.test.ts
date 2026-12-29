import { describe, expect, it } from 'vitest';
import { MeasureLayer } from './measureLayer.ts';

describe('MeasureLayer', () => {
  it('draws a dot, then a line, at its first point under vertical exaggeration, and hides with none', () => {
    const layer = new MeasureLayer();
    expect(layer.actors.every((a) => !a.getVisibility() && !a.getPickable())).toBe(true);
    layer.setPoints([[100, 200, -50]]);
    const data = layer.actors[0].getMapper()!.getInputData();
    expect([data.getNumberOfVerts(), data.getNumberOfLines()]).toEqual([1, 0]);
    layer.setPoints([
      [100, 200, -50],
      [400, 600, -150],
    ]);
    expect([data.getNumberOfVerts(), data.getNumberOfLines()]).toEqual([2, 1]);
    layer.setZScale(4);
    expect(layer.actors[1].getPosition()).toEqual([100, 200, -200]);
    expect(layer.actors.every((a) => a.getVisibility())).toBe(true);
    layer.setPoints([]);
    expect(layer.pointCount).toBe(0);
    expect(layer.actors.every((a) => !a.getVisibility())).toBe(true);
    layer.dispose();
  });
});
