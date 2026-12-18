/**
 * Projected coordinates to lon/lat for tables that give eastings and northings (drilled holes in
 * UTM, for example), from an EPSG code, a proj4 definition or WKT.
 */
import proj4 from 'proj4';

/**
 * proj4 knows few EPSG codes by itself; UTM zones are common in tables, so their codes are spelled
 * out here: NAD83 (269zz), WGS84 north (326zz) and south (327zz).
 */
export function crsDefinition(crs: string): string {
  const m = /^EPSG:(\d+)$/i.exec(crs.trim());
  if (!m) return crs.trim();
  const code = Number(m[1]);
  const zone = code % 100;
  if (code >= 26901 && code <= 26923) return `+proj=utm +zone=${zone} +datum=NAD83 +units=m +no_defs`;
  if (code >= 32601 && code <= 32660) return `+proj=utm +zone=${zone} +datum=WGS84 +units=m +no_defs`;
  if (code >= 32701 && code <= 32760) return `+proj=utm +zone=${zone} +south +datum=WGS84 +units=m +no_defs`;
  if (code === 4326) return 'EPSG:4326';
  if (code === 3857) return 'EPSG:3857';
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
