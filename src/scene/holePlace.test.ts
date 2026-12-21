import { describe, expect, it } from 'vitest';
import proj4 from 'proj4';
import { pathFromDirections, type Hole } from '@data-exp-lab/formats';
import { createSceneTransform, gridUnitMeters, lonLatProjector } from '@data-exp-lab/geo';
import { holeScenePath } from './holePlace';

/** A scene in metres, and holes in a UTM zone far enough off centre that the grids are turned. */
const SCENE = '+proj=tmerc +lat_0=39 +lon_0=-88 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs';
const transform = await createSceneTransform(SCENE);

const east = pathFromDirections([{ from: 0, azimuth: 90, inclination: -45 }], 1000)!;
const reach = 1000 * Math.SQRT1_2;

const hole = (extra: Partial<Hole>): Pick<Hole, 'id' | 'path' | 'xy'> => ({ id: 'A', path: east, ...extra });

describe('holeScenePath', () => {
  it('puts a vertical hole straight below its collar', () => {
    expect(holeScenePath({ id: 'A' }, [5, 7], null, transform, lonLatProjector)).toEqual([
      { depth: 0, east: 5, north: 7, down: 0 },
      { depth: 1, east: 5, north: 7, down: 1 },
    ]);
  });

  it("adds a lon/lat hole's feet along the scene's grid, in its unit", () => {
    const path = holeScenePath(hole({}), [100, 200], null, transform, lonLatProjector);
    expect(path[1].east).toBeCloseTo(100 + reach * 0.3048);
    expect(path[1].north).toBeCloseTo(200);
    expect(path[1].down).toBeCloseTo(reach);
  });

  it("adds a projected hole's feet along the grid of its own CRS", () => {
    const crs = 'EPSG:26915';
    const xy: [number, number] = [700_000, 4_320_000];
    const at = (x: number, y: number) => transform.lonLatToScene(...(proj4('+proj=utm +zone=15 +datum=NAD83 +units=m +no_defs', 'WGS84', [x, y]) as [number, number]));
    const collar = at(...xy);
    const path = holeScenePath(hole({ xy }), collar, crs, transform, lonLatProjector);
    const expected = at(xy[0] + reach * 0.3048, xy[1]);
    expect(path[0]).toMatchObject({ east: collar[0], north: collar[1] });
    expect(path[1].east).toBeCloseTo(expected[0], 3);
    expect(path[1].north).toBeCloseTo(expected[1], 3);
    // Zone 15's east is not the scene's.
    expect(Math.abs(path[1].north - collar[1])).toBeGreaterThan(3);
  });

  it('knows the units of grids, and that longitude and latitude are not lengths', () => {
    expect(gridUnitMeters('EPSG:26915')).toBe(1);
    expect(gridUnitMeters('+proj=utm +zone=15 +datum=NAD83 +units=us-ft +no_defs')).toBeCloseTo(1200 / 3937);
    expect(gridUnitMeters('EPSG:4326')).toBeNull();
    const path = holeScenePath(hole({ xy: [-88, 39] }), [0, 0], 'EPSG:4326', transform, lonLatProjector);
    expect(path[1].east).toBeCloseTo(reach * 0.3048);
  });
});
