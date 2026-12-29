import { describe, expect, it } from 'vitest';
import { horizontalUnit } from '@data-exp-lab/layers';
import { clampToCanvas, fitFrame, gridCoverage, layersAt, mapArea, mapScaleBar, scaleBarLength, unionBox, type LayerExtent } from './minimap';

const layer = (id: string, box: LayerExtent['box'], extra: Partial<LayerExtent> = {}): LayerExtent => ({
  id,
  label: id,
  kind: 'surface',
  visible: true,
  reference: false,
  box,
  ...extra,
});

describe('minimap', () => {
  it('unions boxes', () => {
    expect(unionBox([])).toBeNull();
    expect(unionBox([[0, 1, 0, 1], [-2, 0.5, 3, 4]])).toEqual([-2, 1, 0, 4]);
  });

  it('fits the data, not reference lines', () => {
    const layers = [layer('a', [0, 100, 0, 50]), layer('states', [-1e6, 1e6, -1e6, 1e6], { kind: 'lines', reference: true })];
    const area = mapArea(layers)!;
    expect(area[0]).toBeLessThan(0);
    expect(area[1]).toBeGreaterThan(100);
    expect(area[1] - area[0]).toBeLessThan(200);
  });

  it('pins a point off the canvas to its edge, toward it', () => {
    expect(clampToCanvas([50, 40], 100, 80, 5)).toEqual({ point: [50, 40], inside: true });
    const { point, inside } = clampToCanvas([1050, 40], 100, 80, 5);
    expect(inside).toBe(false);
    expect(point).toEqual([95, 40]);
    const corner = clampToCanvas([-950, -760], 100, 80, 5).point;
    expect(corner[1]).toBeCloseTo(5);
    expect(corner[0]).toBeGreaterThanOrEqual(5);
  });

  it('falls back to reference lines when nothing else has an extent', () => {
    const area = mapArea([layer('states', [-10, 10, -5, 5], { reference: true })])!;
    expect(area[0]).toBeLessThan(-10);
  });

  it('has no area without layers', () => {
    expect(mapArea([])).toBeNull();
  });

  it('pads a single point', () => {
    const area = mapArea([layer('hole', [5, 5, 5, 5], { kind: 'hole' })])!;
    expect(area[1] - area[0]).toBeGreaterThan(0);
  });

  it('maps north up and round-trips', () => {
    const f = fitFrame([0, 200, 0, 100], 200, 200);
    expect(f.scale).toBe(1);
    expect(f.toCanvas([0, 100])).toEqual([0, 50]);
    expect(f.toCanvas([200, 0])).toEqual([200, 150]);
    expect(f.toScene(f.toCanvas([37, 81]))).toEqual([37, 81]);
  });

  it('finds layers under a point, topmost first', () => {
    const layers = [layer('a', [0, 10, 0, 10]), layer('b', [5, 15, 5, 15]), layer('h', [20, 20, 20, 20], { kind: 'hole' })];
    expect(layersAt(layers, [7, 7], 0).map((l) => l.id)).toEqual(['b', 'a']);
    expect(layersAt(layers, [21, 20], 2).map((l) => l.id)).toEqual(['h']);
    expect(layersAt(layers, [-1, -1], 0)).toEqual([]);
  });

  it('picks scale bar lengths of 1, 2 or 5 times a power of ten', () => {
    expect(scaleBarLength(740)).toBe(500);
    expect(scaleBarLength(19)).toBe(10);
    expect(scaleBarLength(2.5)).toBe(2);
    expect(scaleBarLength(0)).toBe(0);
  });

  it('marks the coarse cells that hold data', () => {
    const values = new Float32Array(16).fill(NaN);
    values[0] = 1; // bottom-left node
    values[15] = 2; // top-right node
    const c = gridCoverage({ nx: 4, ny: 4, xmin: 0, ymin: 0, dx: 1, dy: 1, values }, 2);
    expect([c.nx, c.ny]).toEqual([2, 2]);
    expect([...c.cells]).toEqual([1, 0, 0, 1]);
    expect(gridCoverage({ nx: 4, ny: 4, xmin: 0, ymin: 0, dx: 1, dy: 1, values }).cells.filter(Boolean).length).toBe(2);
  });
});

describe('mapScaleBar', () => {
  it('is in metres or km, feet or whole miles, or scene units when the unit is not known', () => {
    expect(mapScaleBar(740, horizontalUnit(1))).toEqual({ length: 500, label: '500 m' });
    expect(mapScaleBar(74_000, horizontalUnit(1))).toEqual({ length: 50_000, label: '50 km' });
    expect(mapScaleBar(4000, horizontalUnit(0.3048))).toEqual({ length: 2000, label: '2,000 ft' });
    const miles = mapScaleBar(120_000, horizontalUnit(1200 / 3937));
    expect(miles.label).toBe('20 mi');
    expect((miles.length * (1200 / 3937)) / 0.3048).toBeCloseTo(20 * 5280, 6);
    expect(mapScaleBar(740, horizontalUnit(0))).toEqual({ length: 500, label: '500 units' });
    expect(mapScaleBar(0, horizontalUnit(1)).length).toBe(0);
  });
});
