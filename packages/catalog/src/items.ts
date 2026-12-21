/** Catalog items read from untrusted JSON, and what the viewer can make of them. */
import { MAX_FOOTPRINT_VERTICES, type CatalogAsset, type LayerKind, type CatalogItem, type Footprint, type LonLatBox } from './types.ts';

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const MAX_ID = 256;
const MAX_ASSETS = 64;

function lonLat(p: unknown): [number, number] {
  if (!Array.isArray(p) || p.length < 2 || !finite(p[0]) || !finite(p[1])) throw new Error('catalog item: positions are [lon, lat]');
  const [lon, lat] = p as [number, number];
  if (Math.abs(lon) > 180 || Math.abs(lat) > 90) throw new Error('catalog item: positions must be lon/lat degrees');
  return [lon, lat];
}

/** A Polygon, MultiPolygon or Point in lon/lat, checked and capped at {@link MAX_FOOTPRINT_VERTICES}. */
export function readFootprint(raw: unknown): Footprint {
  if (!isObject(raw)) throw new Error('catalog item: geometry must be an object');
  let count = 0;
  const ring = (r: unknown) => {
    if (!Array.isArray(r) || r.length < 4) throw new Error('catalog item: a ring needs at least 4 positions');
    count += r.length;
    if (count > MAX_FOOTPRINT_VERTICES) throw new Error(`catalog item: more than ${MAX_FOOTPRINT_VERTICES} vertices`);
    return r.map(lonLat);
  };
  const polygon = (p: unknown) => {
    if (!Array.isArray(p) || p.length === 0) throw new Error('catalog item: a polygon needs rings');
    return p.map(ring);
  };
  switch (raw.type) {
    case 'Point':
      return { type: 'Point', coordinates: lonLat(raw.coordinates) };
    case 'Polygon':
      return { type: 'Polygon', coordinates: polygon(raw.coordinates) };
    case 'MultiPolygon':
      if (!Array.isArray(raw.coordinates) || raw.coordinates.length === 0) throw new Error('catalog item: empty MultiPolygon');
      return { type: 'MultiPolygon', coordinates: raw.coordinates.map(polygon) };
    default:
      throw new Error(`catalog item: unsupported geometry ${JSON.stringify(raw.type)}`);
  }
}

/** [west, south, east, north] of a footprint. */
export function footprintBox(g: Footprint): LonLatBox {
  const pts = g.type === 'Point' ? [g.coordinates] : g.type === 'Polygon' ? g.coordinates.flat() : g.coordinates.flat(2);
  let b: LonLatBox = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of pts) b = [Math.min(b[0], lon), Math.min(b[1], lat), Math.max(b[2], lon), Math.max(b[3], lat)];
  return b;
}

function readAsset(raw: unknown): CatalogAsset {
  if (!isObject(raw) || typeof raw.href !== 'string' || raw.href.length === 0 || raw.href.length > 4096) {
    throw new Error('catalog item: an asset needs an href');
  }
  const asset: CatalogAsset = { href: raw.href };
  if (typeof raw.type === 'string') asset.type = raw.type.slice(0, 200);
  if (typeof raw.title === 'string') asset.title = raw.title.slice(0, 200);
  if (Array.isArray(raw.roles)) asset.roles = raw.roles.filter((r): r is string => typeof r === 'string').slice(0, 16);
  return asset;
}

/** A STAC Item (GeoJSON Feature) from untrusted JSON. Unknown fields are dropped; properties are kept as given. */
export function readItem(raw: unknown, self?: string): CatalogItem {
  if (!isObject(raw) || raw.type !== 'Feature') throw new Error('catalog item: not a GeoJSON Feature');
  const { id } = raw;
  if (typeof id !== 'string' || id.length === 0 || id.length > MAX_ID) throw new Error('catalog item: id must be a string');
  const geometry = readFootprint(raw.geometry);
  const properties = isObject(raw.properties) ? raw.properties : {};
  if (!isObject(raw.assets)) throw new Error(`catalog item ${id}: no assets`);
  const entries = Object.entries(raw.assets).slice(0, MAX_ASSETS);
  const assets = Object.fromEntries(entries.map(([key, a]) => [key, readAsset(a)]));
  const item: CatalogItem = { id, geometry, bbox: footprintBox(geometry), properties, assets };
  if (typeof raw.collection === 'string') item.collection = raw.collection.slice(0, MAX_ID);
  const link = Array.isArray(raw.links) ? raw.links.find((l) => isObject(l) && l.rel === 'self' && typeof l.href === 'string') : undefined;
  const selfHref = (link as { href?: string } | undefined)?.href ?? self;
  if (selfHref) item.self = selfHref;
  return item;
}

/** What one asset can be shown as. */
export interface LoadableAsset {
  key: string;
  asset: CatalogAsset;
  kind: LayerKind;
}

const COG = /^image\/tiff;.*application=geotiff/i;
/** An item may say outright what it is with this property; otherwise its assets' types decide. */
export const KIND_PROPERTY = 'zmapviewer:kind';
const KINDS: readonly LayerKind[] = ['surface', 'points', 'lines', 'image', 'hole', 'mesh'];

function assetKind(asset: CatalogAsset): LayerKind | null {
  const type = asset.type ?? '';
  const path = asset.href.split(/[?#]/)[0].toLowerCase();
  if (COG.test(type) || /\.tiff?$/.test(path)) return 'image';
  if (/geo\+json/.test(type) || path.endsWith('.geojson')) return 'lines';
  if (/zmap/i.test(type) || /\.(zmap|grd|dat)$/.test(path)) return 'surface';
  if (/text\/csv/.test(type) || path.endsWith('.csv')) return 'hole';
  if (/laz|las/.test(type) || /\.(laz|las|copc\.laz)$/.test(path)) return 'points';
  return null;
}

/**
 * The assets of an item the viewer could load, data assets first. Hole sets are several CSV
 * tables, so each table is listed and the loader takes them together.
 */
export function loadableAssets(item: CatalogItem): LoadableAsset[] {
  const said = item.properties[KIND_PROPERTY];
  const forced = typeof said === 'string' && (KINDS as readonly string[]).includes(said) ? (said as LayerKind) : null;
  const out: LoadableAsset[] = [];
  for (const [key, asset] of Object.entries(item.assets)) {
    if (asset.roles?.some((r) => r === 'thumbnail' || r === 'overview' || r === 'metadata')) continue;
    const kind = assetKind(asset);
    if (kind) out.push({ key, asset, kind: forced ?? kind });
  }
  return out.sort((a, b) => Number(!a.asset.roles?.includes('data')) - Number(!b.asset.roles?.includes('data')));
}

/** The kinds an item could be shown as. */
export function itemKinds(item: CatalogItem): LayerKind[] {
  return [...new Set(loadableAssets(item).map((a) => a.kind))];
}

/** An asset's href as an absolute URL, resolved against the item's own URL. */
export function assetUrl(item: CatalogItem, asset: CatalogAsset): string {
  return new URL(asset.href, item.self ?? undefined).href;
}
