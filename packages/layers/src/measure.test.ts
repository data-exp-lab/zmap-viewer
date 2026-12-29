import { describe, expect, it } from 'vitest';
import { formatFeetOrMetres, formatLength, measure, measurePath, measurementRows, segmentLength } from './measure.ts';
import { horizontalUnit } from './scaleBar.ts';

const metres = horizontalUnit(1);
const feet = horizontalUnit(0.3048);
const unknown = horizontalUnit(0);

describe('measure', () => {
  it('gives ground and straight distances, elevation change, bearing and plunge', () => {
    // 300 m east and 400 m north, 1000 ft down.
    const m = measure([0, 0, 500], [300, 400, -500], metres);
    expect(m.horizontal).toBe(500);
    expect(m.vertical).toBe(-1000);
    expect(m.slant).toBeCloseTo(Math.hypot(500 / 0.3048, 1000), 6);
    expect(m.bearing).toBeCloseTo(36.87, 2);
    expect(m.plunge).toBeCloseTo((Math.atan2(1000, 500 / 0.3048) * 180) / Math.PI, 6);
  });

  it('measures bearings all the way round and up as a negative plunge', () => {
    expect(measure([0, 0, 0], [-10, 0, 0], feet).bearing).toBeCloseTo(270, 6);
    expect(measure([0, 0, 0], [0, -10, 0], feet).bearing).toBeCloseTo(180, 6);
    expect(measure([0, 0, 0], [10, 0, 10], feet).plunge).toBeCloseTo(-45, 6);
  });

  it('has no bearing straight up or down, and no straight line or plunge without a unit', () => {
    expect(measure([5, 5, 0], [5, 5, -100], feet)).toMatchObject({ horizontal: 0, bearing: null, plunge: 90, slant: 100 });
    expect(measure([0, 0, 0], [3, 4, 10], unknown)).toMatchObject({ horizontal: 5, slant: null, plunge: null });
  });
});

describe('formatting', () => {
  it('writes lengths in the scene\'s system with three figures', () => {
    expect(formatLength(523.4, metres)).toBe('523 m');
    expect(formatLength(12345, metres)).toBe('12.3 km');
    expect(formatLength(1234, feet)).toBe('1,230 ft');
    expect(formatLength(21120, feet)).toBe('4 mi');
    expect(formatLength(7.254, unknown)).toBe('7.25 units');
    expect(formatFeetOrMetres(10000, metres)).toBe('3.05 km');
  });

  it('lists the rows it can give', () => {
    const rows = measurementRows([[0, 0, 500], [300, 400, -500]], metres);
    expect(rows.map(([k]) => k)).toEqual(['Along the ground', 'Elevation change', 'Straight line', 'Grid bearing', 'Plunge']);
    expect(Object.fromEntries(rows)).toMatchObject({ 'Along the ground': '500 m', 'Elevation change': '-1,000 ft', 'Grid bearing': '37°', Plunge: '31.4° down' });
    const up = Object.fromEntries(measurementRows([[0, 0, 0], [3, 4, 12]], unknown));
    expect(up).toEqual({ 'Along the ground': '5 units', 'Elevation change': '+12 ft', 'Grid bearing': '37°' });
  });
});

describe('paths', () => {
  const path: [number, number, number][] = [
    [0, 0, 0],
    [300, 400, 0],
    [300, 1400, -1000],
  ];

  it('sums the segments and measures first to last', () => {
    const p = measurePath(path, metres);
    expect(p.horizontal).toBe(1500);
    expect(p.slant).toBeCloseTo(500 / 0.3048 + Math.hypot(1000 / 0.3048, 1000), 6);
    expect(p.segments).toBe(2);
    expect(p.ends.horizontal).toBeCloseTo(Math.hypot(300, 1400), 9);
    expect(measurePath(path, unknown).slant).toBeNull();
  });

  it('reads out a path, and nothing for fewer than two points', () => {
    const rows = Object.fromEntries(measurementRows(path, metres));
    expect(Object.keys(rows)).toEqual(['Path along the ground', 'Path in straight lines', 'Segments', 'First to last, ground', 'Elevation change', 'Straight line', 'Grid bearing', 'Plunge']);
    expect(rows).toMatchObject({ 'Path along the ground': '1.5 km', Segments: '2', 'First to last, ground': '1.43 km', 'Elevation change': '-1,000 ft' });
    expect(measurementRows(path.slice(0, 1), metres)).toEqual([]);
  });

  it('labels a segment by its straight length, or its ground length without a unit', () => {
    expect(segmentLength([0, 0, 0], [300, 400, 0], metres)).toBe('500 m');
    expect(segmentLength([0, 0, 0], [3, 4, 100], unknown)).toBe('5 units');
  });
});
