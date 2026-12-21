/**
 * A catalog of data the viewer can search and load from, shaped after STAC (SpatioTemporal Asset
 * Catalog): items with a lon/lat footprint, properties, and assets that are files. STAC is what
 * ArcGIS Pro, QGIS, pystac-client and JupyterGIS already speak, so a catalog served as a STAC API
 * (or as static STAC files) works here and there alike. See docs/catalog.md.
 */
import type { MultiPolygon, Point, Polygon } from 'geojson';

/** What the viewer can show an asset as; the same names as the viewer's layer kinds. */
export type LayerKind = 'surface' | 'points' | 'lines' | 'image' | 'hole' | 'mesh';

/** Footprints and query regions: WGS84 lon/lat, as in GeoJSON. */
export type Footprint = Polygon | MultiPolygon | Point;
export type Region = Polygon | Point;

/** [west, south, east, north], degrees. */
export type LonLatBox = [number, number, number, number];

export interface CatalogAsset {
  /** Absolute URL, or relative to the item it came from. */
  href: string;
  /** Media type, e.g. `image/tiff; application=geotiff; profile=cloud-optimized`, `text/csv`. */
  type?: string;
  title?: string;
  /** STAC roles, e.g. `data`, `overview`, `metadata`. */
  roles?: string[];
}

export interface CatalogItem {
  id: string;
  /** The collection it belongs to, when the catalog has them. */
  collection?: string;
  geometry: Footprint;
  bbox: LonLatBox;
  /** STAC properties: `title`, `datetime`, and anything else the catalog records. */
  properties: Record<string, unknown>;
  assets: Record<string, CatalogAsset>;
  /** The URL the item was read from, for resolving relative asset hrefs. */
  self?: string;
}

export interface CatalogQuery {
  /** Words that must all appear in an item's id, title or description. */
  text?: string;
  /** Items whose footprint intersects this region. */
  intersects?: Region;
  bbox?: LonLatBox;
  collections?: string[];
  /** RFC 3339 instant or interval (`a/b`, either end `..`), as STAC's `datetime`. */
  datetime?: string;
  /** Only items the viewer can show as one of these kinds. */
  kinds?: LayerKind[];
  /** Most items in one page. */
  limit?: number;
}

export interface CatalogPage {
  items: CatalogItem[];
  /** Pass to {@link Catalog.next} for the following page; absent on the last. */
  next?: unknown;
  /** Total matches, when the catalog says. */
  matched?: number;
}

export interface CatalogCollection {
  id: string;
  title: string;
  description?: string;
  /** Overall extent, when the catalog gives one. */
  bbox?: LonLatBox;
}

/** A catalog to search. Responses are untrusted: implementations check what they return. */
export interface Catalog {
  readonly id: string;
  readonly label: string;
  collections(signal?: AbortSignal): Promise<CatalogCollection[]>;
  search(query: CatalogQuery, signal?: AbortSignal): Promise<CatalogPage>;
  next(token: unknown, signal?: AbortSignal): Promise<CatalogPage>;
}

/** Most items accepted in one page, whatever a catalog sends. */
export const MAX_PAGE_ITEMS = 1000;
/** Most vertices in a footprint or a query region. */
export const MAX_FOOTPRINT_VERTICES = 10_000;
