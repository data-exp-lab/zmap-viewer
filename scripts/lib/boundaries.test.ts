import type { FeatureCollection, Geometry } from 'geojson';
import { describe, expect, it } from 'vitest';
import { buildBoundaries, filterByState, roundCoord, type Line } from './boundaries.ts';

const X0 = -90.123456789;
const Y0 = 40.987654321;

function square(x0: number, x1: number, props: Record<string, unknown>) {
  const ring = [
    [X0 + x0, Y0],
    [X0 + x1, Y0],
    [X0 + x1, Y0 + 1],
    [X0 + x0, Y0 + 1],
    [X0 + x0, Y0],
  ];
  return { type: 'Feature' as const, properties: props, geometry: { type: 'Polygon' as const, coordinates: [ring] } };
}

function collection(features: ReturnType<typeof square>[]): FeatureCollection<Geometry, Record<string, unknown>> {
  return { type: 'FeatureCollection', features };
}

// State "01" holds counties A (x 0..1) and B (x 1..2); state "02" holds county C (x 2..3).
const STATES = collection([square(0, 2, { STATEFP: '01' }), square(2, 3, { STATEFP: '02' }), square(5, 6, { STATEFP: '99' })]);
const COUNTIES = collection([
  square(0, 1, { STATEFP: '01', NAME: 'A' }),
  square(1, 2, { STATEFP: '01', NAME: 'B' }),
  square(2, 3, { STATEFP: '02', NAME: 'C' }),
  square(5, 6, { STATEFP: '99', NAME: 'D' }),
]);

const OUT = buildBoundaries(STATES, COUNTIES, { source: 'test', vintage: 2024, statefp: ['01', '02'] });

/** Segments keyed by endpoints relative to (X0, Y0), so a line's splitting doesn't matter. */
function segments(lines: Line[]): string[] {
  const keys: string[] = [];
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const pts = [line[i - 1], line[i]].map(([x, y]) => `${Math.round(x - X0)},${Math.round(y - Y0)}`).sort();
      keys.push(pts.join('|'));
    }
  }
  return keys.sort();
}

const count = (keys: string[], key: string) => keys.filter((k) => k === key).length;

describe('buildBoundaries', () => {
  it('draws a county border inside one state once, as a county line', () => {
    expect(segments(OUT.county)).toEqual(['1,0|1,1']);
    expect(count(segments(OUT.state), '1,0|1,1')).toBe(0);
  });

  it('draws a border between two states as a state line only', () => {
    const state = segments(OUT.state);
    expect(count(state, '2,0|2,1')).toBe(1);
    expect(count(segments(OUT.county), '2,0|2,1')).toBe(0);
  });

  it('includes outer state borders once each', () => {
    expect(segments(OUT.state)).toEqual(
      ['0,0|0,1', '0,0|2,0', '2,0|3,0', '0,1|2,1', '2,1|3,1', '2,0|2,1', '3,0|3,1'].sort(),
    );
  });

  it('drops states not in the filter', () => {
    const xs = [...OUT.state, ...OUT.county].flat().map(([x]) => x - X0);
    expect(Math.max(...xs)).toBeLessThan(4);
    expect(filterByState(COUNTIES, ['02']).features.map((f) => f.properties?.NAME)).toEqual(['C']);
  });

  it('rounds coordinates to 5 decimals', () => {
    for (const [x, y] of [...OUT.state, ...OUT.county].flat()) {
      expect(x).toBe(roundCoord(x));
      expect(y).toBe(roundCoord(y));
      expect(Number.isInteger(Math.round(x * 1e5))).toBe(true);
    }
    expect(OUT.county[0][0][0]).toBe(-89.12346);
    expect(roundCoord(-90.123456789)).toBe(-90.12346);
  });

  it('carries source and vintage', () => {
    expect(OUT.source).toBe('test');
    expect(OUT.vintage).toBe(2024);
  });
});
