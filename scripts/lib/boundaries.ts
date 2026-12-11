import type { FeatureCollection, Geometry, MultiLineString, Position } from 'geojson';
import { mesh } from 'topojson-client';
import { topology } from 'topojson-server';
import type { GeometryObject } from 'topojson-specification';

/** Illinois and its neighbours: IL, IN, KY, MO, IA, WI. */
export const DEFAULT_STATEFP = ['17', '18', '21', '29', '19', '55'] as const;

export type LonLat = [number, number];
export type Line = LonLat[];

export interface BoundaryLines {
  source: string;
  vintage: number;
  state: Line[];
  county: Line[];
}

type Polygons = FeatureCollection<Geometry, Record<string, unknown> | null>;

export function filterByState(fc: Polygons, statefp: readonly string[]): Polygons {
  const keep = new Set(statefp);
  return {
    type: 'FeatureCollection',
    features: fc.features.filter((f) => keep.has(stateOf(f))),
  };
}

function stateOf(f: { properties?: object | null }): string {
  const value = (f.properties as Record<string, unknown> | null | undefined)?.STATEFP;
  return typeof value === 'string' ? value : '';
}

export function roundCoord(value: number, decimals = 5): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function toLines(multi: MultiLineString, decimals: number): Line[] {
  return multi.coordinates
    .map((line) => dedupe(line.map((p: Position): LonLat => [roundCoord(p[0], decimals), roundCoord(p[1], decimals)])))
    .filter((line) => line.length >= 2);
}

function dedupe(line: Line): Line {
  return line.filter((p, i) => i === 0 || p[0] !== line[i - 1][0] || p[1] !== line[i - 1][1]);
}

/** Every state border once, outer borders included. */
export function stateMesh(states: Polygons, decimals = 5): Line[] {
  const topo = topology({ states });
  return toLines(mesh(topo, topo.objects.states as GeometryObject), decimals);
}

/**
 * County borders shared by two counties of the same state. Borders on a state
 * line and the outer edge of the set are left to {@link stateMesh}.
 */
export function countyMesh(counties: Polygons, decimals = 5): Line[] {
  const topo = topology({ counties });
  const sameState = (a: GeometryObject, b: GeometryObject) => a !== b && stateOf(a) === stateOf(b);
  return toLines(mesh(topo, topo.objects.counties as GeometryObject, sameState), decimals);
}

export function buildBoundaries(
  states: Polygons,
  counties: Polygons,
  options: { source: string; vintage: number; statefp?: readonly string[]; decimals?: number },
): BoundaryLines {
  const statefp = options.statefp ?? DEFAULT_STATEFP;
  const decimals = options.decimals ?? 5;
  return {
    source: options.source,
    vintage: options.vintage,
    state: stateMesh(filterByState(states, statefp), decimals),
    county: countyMesh(filterByState(counties, statefp), decimals),
  };
}
