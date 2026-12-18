/**
 * Regions to search a catalog by, from what a person has in the scene: a selection (a picked
 * spot, a box, or a drawn polygon), the ground in view, or the extent of some layers. All are in
 * the scene's projected CRS and leave here as lon/lat GeoJSON.
 */
import type { Polygon } from 'geojson';
import { selectionToGeoJson, type SceneTransform, type Selection } from '@data-exp-lab/geo';
import { footprintBox } from './items.ts';
import type { LonLatBox, Region } from './types.ts';

type ToLonLat = Pick<SceneTransform, 'sceneToLonLatBatch'>;

/** Each straight edge in the scene is curved in lon/lat; it is sampled this many times. */
const EDGE_SAMPLES = 16;

/** Most vertices sent to a catalog; drawn polygons are thinned to this. STAC APIs cap request bodies. */
export const MAX_REGION_VERTICES = 1000;

/** The region of a selection. */
export function selectionRegion(s: Selection, transform: ToLonLat): Region {
  return selectionToGeoJson(s.kind === 'polygon' ? { ...s, ring: thin(s.ring, MAX_REGION_VERTICES) } : s, transform).geometry;
}

/** A polygon in scene x, y as lon/lat, its edges sampled so it keeps its shape. */
export function scenePolygonRegion(ring: readonly [number, number][], transform: ToLonLat): Polygon {
  if (ring.length < 3) throw new Error('region: a polygon needs 3 vertices');
  const thinned = thin(ring, Math.floor(MAX_REGION_VERTICES / EDGE_SAMPLES));
  const xs: number[] = [];
  const ys: number[] = [];
  for (let e = 0; e < thinned.length; e++) {
    const [a, b] = [thinned[e], thinned[(e + 1) % thinned.length]];
    for (let t = 0; t < EDGE_SAMPLES; t++) {
      xs.push(a[0] + (t / EDGE_SAMPLES) * (b[0] - a[0]));
      ys.push(a[1] + (t / EDGE_SAMPLES) * (b[1] - a[1]));
    }
  }
  const lon = Float64Array.from(xs);
  const lat = Float64Array.from(ys);
  transform.sceneToLonLatBatch(lon, lat);
  const coords = Array.from(lon, (x, k) => [x, lat[k]]);
  if (coords.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) throw new Error('region: outside the CRS');
  coords.push(coords[0]);
  return { type: 'Polygon', coordinates: [coords] };
}

/** The ground in view (the engine's view footprint polygon), or null when no ground is in view. */
export function viewRegion(footprintPolygon: readonly [number, number][], transform: ToLonLat): Polygon | null {
  return footprintPolygon.length >= 3 ? scenePolygonRegion(footprintPolygon, transform) : null;
}

/** The scene box [xmin, xmax, ymin, ymax] (such as layers' extent) as a region. */
export function boxRegion([xmin, xmax, ymin, ymax]: readonly [number, number, number, number], transform: ToLonLat): Polygon {
  return scenePolygonRegion(
    [
      [xmin, ymin],
      [xmax, ymin],
      [xmax, ymax],
      [xmin, ymax],
    ],
    transform,
  );
}

export function regionBox(r: Region): LonLatBox {
  return footprintBox(r);
}

/** Every k-th vertex, so at most `max` remain. Drawn outlines are dense; their shape survives this. */
function thin<T>(ring: readonly T[], max: number): T[] {
  if (ring.length <= max) return [...ring];
  const step = ring.length / max;
  return Array.from({ length: max }, (_, k) => ring[Math.floor(k * step)]);
}

