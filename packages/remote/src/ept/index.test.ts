import { describe, expect, it } from 'vitest';
import { MAX_RING_VERTICES, parseProjectYear, simplifyRing, toProjectEntry, type Ring } from './index.ts';

describe('parseProjectYear', () => {
  it.each([
    ['IL_Made_Up_County_2021', 2021],
    ['IL_Made_Up_County_D23', 2023],
    ['IL_Made_Up_County_2012-2014', 2014],
  ])('reads %s as %i', (name, year) => {
    expect(parseProjectYear(name)).toBe(year);
  });

  it.each(['IL_Made_Up_County', 'IL_2019_Made_Up', 'IL_Made_Up_12'])('returns null for %s', (name) => {
    expect(parseProjectYear(name)).toBeNull();
  });
});

function circle(vertices: number): Ring {
  const ring = Array.from({ length: vertices }, (_, i) => {
    const angle = (2 * Math.PI * i) / vertices;
    return [10 + Math.cos(angle), 20 + Math.sin(angle)];
  });
  return [...ring, ring[0]];
}

describe('simplifyRing', () => {
  it('limits a detailed ring and keeps it closed', () => {
    const ring = simplifyRing(circle(500));
    expect(ring).toHaveLength(MAX_RING_VERTICES);
    expect(ring.at(-1)).toEqual(ring[0]);
  });

  it('drops collinear vertices', () => {
    const square = [[0, 0], [1, 0], [2, 0], [2, 2], [0, 2], [0, 0]];
    expect(simplifyRing(square)).toEqual([[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]);
  });

  it('does not collapse a ring smaller than the tolerance', () => {
    expect(simplifyRing(circle(20), MAX_RING_VERTICES, 100)).toHaveLength(4);
  });
});

describe('toProjectEntry', () => {
  const outer = [[-1, 1], [1, 1], [1, 3], [-1, 3], [-1, 1]];
  const island = [[2, 1], [3, 1], [3, 2], [2, 1]];
  const properties = { name: 'IL_Made_Up_D22', url: 'https://example.invalid/IL_Made_Up_D22/ept.json', count: 1234 };

  it('converts a boundary feature', () => {
    const entry = toProjectEntry({ properties, geometry: { type: 'MultiPolygon', coordinates: [[outer], [island]] } });
    expect(entry).toMatchObject({
      name: 'IL_Made_Up_D22',
      eptUrl: properties.url,
      points: 1234,
      year: 2022,
      bboxLonLat: [-1, 1, 3, 3],
      polygon: [[outer], [island]],
    });
    const expected = [-111319.5, 111325.1, 333958.5, 334111.2];
    entry.bbox3857.forEach((value, i) => expect(Math.abs(value - expected[i])).toBeLessThan(2));
  });

  it('wraps a Polygon as a MultiPolygon', () => {
    expect(toProjectEntry({ properties, geometry: { type: 'Polygon', coordinates: [outer] } }).polygon).toEqual([[outer]]);
  });
});
