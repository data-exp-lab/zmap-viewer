import { describe, expect, it } from 'vitest';
import { crsDefinition, lonLatProjector } from './projector.ts';

describe('lonLatProjector', () => {
  it('places UTM zone 16N (NAD83) eastings and northings', () => {
    const x = Float64Array.of(500000);
    const y = Float64Array.of(4650000);
    lonLatProjector('EPSG:26916')(x, y);
    // The zone's central meridian is 87°W; 4650 km north is about 42°N.
    expect(x[0]).toBeCloseTo(-87, 6);
    expect(y[0]).toBeCloseTo(42.0, 0);
  });

  it('takes proj4 strings, and refuses EPSG codes it cannot spell out', () => {
    expect(crsDefinition('+proj=utm +zone=15 +datum=NAD83')).toBe('+proj=utm +zone=15 +datum=NAD83');
    expect(crsDefinition('EPSG:32716')).toContain('+zone=16 +south');
    expect(() => crsDefinition('EPSG:3435')).toThrow(/proj4 or WKT/);
  });
});
