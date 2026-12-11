import { describe, expect, it } from 'vitest';
import { BoundaryLayer, DEFAULT_LINE_STYLES } from './boundaryLayer.ts';

describe('BoundaryLayer styles', () => {
  it('starts from the defaults and applies changes to the actor', () => {
    const layer = new BoundaryLayer();
    expect(layer.getStyle('county')).toEqual(DEFAULT_LINE_STYLES.county);

    layer.setStyle('county', { color: '#ff0000' });
    layer.setStyle('state', { width: 5 });
    expect(layer.getStyle('county')).toEqual({ ...DEFAULT_LINE_STYLES.county, color: '#ff0000' });
    const [state, county] = layer.actors;
    expect(county.getProperty().getColor()).toEqual([1, 0, 0]);
    expect(state.getProperty().getLineWidth()).toBe(5);
    layer.dispose();
  });
});
