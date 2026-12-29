import { describe, expect, it } from 'vitest';
import type { Bounds } from '@data-exp-lab/core';
import {
  formatDistance,
  horizontalUnit,
  niceStep,
  scaleBarGeometry,
  scaleBarLabels,
  scaleBarSpec,
  thinLabels,
  type PlacedLabel,
} from './scaleBar.ts';

const metres = horizontalUnit(1);
const feet = horizontalUnit(0.3048);
const usFeet = horizontalUnit(1200 / 3937);

describe('niceStep', () => {
  it('is 1, 2 or 5 times a power of ten, dividing the span into at most that many parts', () => {
    expect(niceStep(1000, 10)).toBe(100);
    expect(niceStep(1100, 10)).toBe(200);
    expect(niceStep(3700, 10)).toBe(500);
    expect(niceStep(0.37, 10)).toBe(0.05);
    expect(niceStep(0, 10)).toBe(0);
  });
});

describe('horizontalUnit', () => {
  it('knows metres and both feet, else plain units', () => {
    expect(metres.name).toBe('m');
    expect(feet.name).toBe('ft');
    expect(usFeet.name).toBe('ft');
    expect(horizontalUnit(0).name).toBe('units');
    expect(horizontalUnit(NaN).name).toBe('units');
  });
});

describe('scaleBarSpec', () => {
  const domain: Bounds = [1000, 21000, 5000, 13000, -7350, 1220];

  it('stands at the south-west corner, its post on round elevations spanning the data', () => {
    const s = scaleBarSpec(domain, null, metres);
    expect([s.x, s.y]).toEqual([1000, 5000]);
    expect(s.step).toBe(1000);
    expect(s.bottom).toBe(-8000);
    expect(s.top).toBe(2000);
    expect((s.top - s.bottom) / s.step).toBeLessThanOrEqual(10);
    expect(s.bottom).toBeLessThanOrEqual(domain[4]);
    expect(s.top).toBeGreaterThanOrEqual(domain[5]);
  });

  it('stands where it is put', () => {
    const s = scaleBarSpec(domain, [4000, 6000], metres);
    expect([s.x, s.y]).toEqual([4000, 6000]);
  });

  it('measures its arms in round metres, or round feet for a scene in feet', () => {
    // Half the narrower side is 4000 units.
    const m = scaleBarSpec(domain, null, metres);
    expect(m.arm).toBe(2000);
    expect(m.armStep).toBe(500);
    const ft = scaleBarSpec(domain, null, feet);
    expect(ft.arm).toBe(2000);
    expect(ft.armStep).toBe(500);
    // Past a mile, round miles: half of 80,000 ft is 7.6 mi, so 5 mi.
    const miles = scaleBarSpec([0, 200000, 0, 80000, 0, 100], null, usFeet);
    expect((miles.arm * (1200 / 3937)) / 0.3048).toBeCloseTo(5 * 5280, 6);
    expect(formatDistance(miles.arm, usFeet)).toBe('5 mi');
    expect(miles.arm / miles.armStep).toBe(5);
    // Kilometre units: 4 km is round to 2 km.
    const km = scaleBarSpec([0, 20, 0, 8, 0, 100], null, horizontalUnit(1000));
    expect(km.arm).toBe(2);
    // 1600 m in a scene in 10 m units.
    const tens = scaleBarSpec([0, 1000, 0, 320, 0, 100], null, horizontalUnit(10));
    expect(tens.arm * 10).toBe(1000);
    expect(tens.arm / tens.armStep).toBe(5);
  });

  it('keeps a flat or tiny domain drawable', () => {
    const s = scaleBarSpec([0, 100, 0, 0, 50, 50], null, metres);
    expect(s.top).toBeGreaterThan(s.bottom);
    expect(s.arm).toBeGreaterThan(0);
  });
});

describe('formatDistance', () => {
  it('writes metres, kilometres, feet and whole miles', () => {
    expect(formatDistance(500, metres)).toBe('500 m');
    expect(formatDistance(2000, metres)).toBe('2 km');
    expect(formatDistance(2000, feet)).toBe('2,000 ft');
    expect(formatDistance(10560, feet)).toBe('2 mi');
    expect(formatDistance(50, horizontalUnit(0))).toBe('50 units');
  });
});

describe('scaleBarGeometry and scaleBarLabels', () => {
  const s = scaleBarSpec([0, 8000, 0, 8000, -900, 0], null, metres);

  it('alternates the stripes of the post and of both arms', () => {
    const g = scaleBarGeometry(s);
    const posts = (s.top - s.bottom) / s.step;
    const arms = Math.round(s.arm / s.armStep);
    expect(g.shades.length).toBe(posts + 2 * arms);
    expect([...g.shades.slice(0, 3)]).toEqual([0, 1, 0]);
    expect(g.lines.length).toBe(3 * g.shades.length);
    expect(g.origin).toEqual([0, 0, s.top]);
    // The post runs down from the top; the arms along +x and +y at the top.
    expect([...g.points.slice(0, 6)]).toEqual([0, 0, 0, 0, 0, -s.step]);
    const last = g.points.slice(-6);
    expect([...last]).toEqual([0, s.arm - s.armStep, 0, 0, s.arm, 0]);
  });

  it('labels every stripe boundary of the post and the end of each arm', () => {
    const labels = scaleBarLabels(s);
    const posts = labels.filter((l) => l.kind === 'post');
    expect(posts.map((l) => l.text)).toEqual(['0 ft', '-100 ft', '-200 ft', '-300 ft', '-400 ft', '-500 ft', '-600 ft', '-700 ft', '-800 ft', '-900 ft']);
    const arms = labels.filter((l) => l.kind === 'arm');
    expect(arms.map((l) => l.at)).toEqual([
      [s.arm, 0, s.top],
      [0, s.arm, s.top],
    ]);
    expect(arms[0].text).toBe('2 km');
  });
});

describe('thinLabels', () => {
  const post = (y: number): PlacedLabel => ({ text: String(y), kind: 'post', x: 100, y });

  it('drops post labels that crowd, keeping both ends', () => {
    const labels = [0, 5, 10, 15, 20, 25, 30].map(post);
    const kept = thinLabels(labels, 12).map((l) => l.y);
    expect(kept[0]).toBe(0);
    expect(kept.at(-1)).toBe(30);
    for (let k = 1; k < kept.length; k++) expect(kept[k] - kept[k - 1]).toBeGreaterThanOrEqual(12);
  });

  it('keeps every arm label and a lone post label', () => {
    const arm: PlacedLabel = { text: '1 km', kind: 'arm', x: 0, y: 0 };
    expect(thinLabels([post(0), arm, { ...arm, x: 1 }], 50)).toHaveLength(3);
  });
});
