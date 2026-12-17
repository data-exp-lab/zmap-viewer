import { describe, expect, it } from 'vitest';
import { defaultLayerSettings } from './document';
import { MIXED, selectGroup, selectLayers, setOnLayers, sharedFields } from './layerSelection';

const order = ['a', 'b', 'c', 'd', 'e'];

describe('selectLayers', () => {
  it('replaces, toggles and extends by range', () => {
    expect(selectLayers(['a', 'b'], order, 'c', 'replace')).toEqual(['c']);
    expect(selectLayers(['a'], order, 'c', 'toggle')).toEqual(['a', 'c']);
    expect(selectLayers(['a', 'c'], order, 'a', 'toggle')).toEqual(['c']);
    expect(selectLayers(['b'], order, 'd', 'range')).toEqual(['b', 'c', 'd']);
    // Upward from the last picked, keeping what else was selected; the clicked layer ends last.
    expect(selectLayers(['e', 'd'], order, 'b', 'range')).toEqual(['e', 'd', 'c', 'b']);
    expect(selectLayers([], order, 'b', 'range')).toEqual(['b']);
  });
});

describe('sharedFields', () => {
  it('lists the settings all the layers have, marking those that differ', () => {
    const lines = defaultLayerSettings('lines', { width: 3 });
    const image = defaultLayerSettings('image', { opacity: 0.5 });
    expect(sharedFields([lines, image])).toEqual([
      { key: 'visible', value: true },
      { key: 'drapeTarget', value: null },
      { key: 'elevation', value: null },
    ]);
    const surfaces = [defaultLayerSettings('surface'), defaultLayerSettings('surface', { opacity: 0.2 })];
    expect(sharedFields(surfaces)).toEqual([
      { key: 'visible', value: true },
      { key: 'opacity', value: MIXED },
    ]);
    expect(sharedFields([])).toEqual([]);
  });

  it('sets one setting on every selected layer', () => {
    expect(setOnLayers(['a', 'b'], 'opacity', 0.5)).toEqual([
      { path: ['layers', 'a', 'opacity'], value: 0.5 },
      { path: ['layers', 'b', 'opacity'], value: 0.5 },
    ]);
  });
});

describe('selectGroup', () => {
  it('picks a group, or toggles it in and out of the selection', () => {
    expect(selectGroup(['x'], ['a', 'b'], 'replace')).toEqual(['a', 'b']);
    expect(selectGroup(['x', 'a'], ['a', 'b'], 'toggle')).toEqual(['x', 'a', 'b']);
    expect(selectGroup(['b', 'x', 'a'], ['a', 'b'], 'toggle')).toEqual(['x']);
  });
});
