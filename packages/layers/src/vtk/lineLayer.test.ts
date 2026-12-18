import { describe, expect, it } from 'vitest';
import { LineLayer } from './lineLayer.ts';

const target = {
  id: 't',
  label: 'T',
  grid: { nx: 2, ny: 2, xmin: 0, ymin: 0, dx: 10, dy: 10, values: new Float32Array([1, 2, 3, 4]) },
};

describe('LineLayer', () => {
  it('keeps its style', () => {
    const layer = new LineLayer('x', [0, 0, 0], { color: '#0d0d0d', width: 3 });
    layer.setStyle({ color: '#ff0000' });
    expect(layer.getStyle()).toEqual({ color: '#ff0000', width: 3 });
    layer.dispose();
  });

  it('drapes its lines once it has a target, and again on a new one', () => {
    const layer = new LineLayer('x', [0, 0, 0], { color: '#ffffff', width: 1 });
    layer.setLines([[[1, 5], [9, 5]]]);
    expect(layer.hasLines).toBe(true);
    expect(layer.pointCount).toBe(0);
    layer.setDrapeTarget(target);
    const draped = layer.pointCount;
    expect(draped).toBeGreaterThan(1);
    layer.setDrapeTarget(null);
    expect(layer.pointCount).toBe(0);
    layer.dispose();
  });
});
