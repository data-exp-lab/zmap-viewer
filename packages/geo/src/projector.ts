/**
 * Projected coordinates to lon/lat for tables that give eastings and northings (drilled holes in
 * UTM, for example), from an EPSG code, a proj4 definition or WKT.
 */
import proj4 from 'proj4';

/**
 * proj4 knows few EPSG codes by itself. The common ones in tables and grids are spelled out here:
 * UTM zones on NAD83 (269zz), WGS84 (326zz, 327zz), ETRS89 (258zz), GDA94 (283zz) and GDA2020
 * (78zz), and a few national grids. Projected ones carry `+title=EPSG:<code>`, which names them.
 */
const NAMED: Record<number, string> = {
  5070: '+proj=aea +lat_0=23 +lon_0=-96 +lat_1=29.5 +lat_2=45.5 +x_0=0 +y_0=0 +datum=NAD83 +units=m +no_defs',
  6350: '+proj=aea +lat_0=23 +lon_0=-96 +lat_1=29.5 +lat_2=45.5 +x_0=0 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs',
  27700: '+proj=tmerc +lat_0=49 +lon_0=-2 +k=0.9996012717 +x_0=400000 +y_0=-100000 +ellps=airy +towgs84=446.448,-125.157,542.06,0.15,0.247,0.842,-20.489 +units=m +no_defs',
  28992: '+proj=sterea +lat_0=52.1561605555556 +lon_0=5.38763888888889 +k=0.9999079 +x_0=155000 +y_0=463000 +ellps=bessel +towgs84=565.417,50.3319,465.552,-0.398957,0.343988,-1.8774,4.0725 +units=m +no_defs',
};

function projected(code: number): string | null {
  const zone = code % 100;
  if (code >= 26901 && code <= 26923) return `+proj=utm +zone=${zone} +datum=NAD83 +units=m +no_defs`;
  if (code >= 32601 && code <= 32660) return `+proj=utm +zone=${zone} +datum=WGS84 +units=m +no_defs`;
  if (code >= 32701 && code <= 32760) return `+proj=utm +zone=${zone} +south +datum=WGS84 +units=m +no_defs`;
  if (code >= 25828 && code <= 25838) return `+proj=utm +zone=${zone} +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs`;
  if (code >= 28348 && code <= 28358) return `+proj=utm +zone=${zone} +south +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs`;
  if (code >= 7846 && code <= 7859) return `+proj=utm +zone=${code - 7800} +south +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs`;
  return NAMED[code] ?? null;
}

export function crsDefinition(crs: string): string {
  const m = /^EPSG:(\d+)$/i.exec(crs.trim());
  if (!m) return crs.trim();
  const code = Number(m[1]);
  if (code === 4326) return 'EPSG:4326';
  if (code === 4269) return 'EPSG:4269';
  if (code === 3857) return 'EPSG:3857';
  const def = projected(code);
  if (def) return `+title=EPSG:${code} ${def}`;
  throw new Error(`unknown coordinate system ${crs}: give a proj4 or WKT definition`);
}

/** Turns x, y in `crs` into lon, lat in place; points that cannot be projected become NaN. */
export function lonLatProjector(crs: string): (x: Float64Array, y: Float64Array) => void {
  const converter = proj4(crsDefinition(crs), proj4.WGS84);
  return (x, y) => {
    for (let k = 0; k < x.length; k++) {
      try {
        const [lon, lat] = converter.forward([x[k], y[k]]);
        x[k] = Number.isFinite(lon) ? lon : NaN;
        y[k] = Number.isFinite(lat) ? lat : NaN;
      } catch {
        x[k] = NaN;
        y[k] = NaN;
      }
    }
  };
}

/** Metres per unit of a projected `crs`; null for a geographic one, whose x and y are not lengths. */
export function gridUnitMeters(crs: string): number | null {
  const { projName, to_meter } = new proj4.Proj(crsDefinition(crs)) as InstanceType<typeof proj4.Proj> & { projName?: string; to_meter?: number };
  return projName === 'longlat' ? null : (to_meter ?? 1);
}
