/**
 * What columns of a table of samples mean, found from their names: where each row is (scene x/y,
 * or longitude and latitude), its elevation or depth, and its id. Names compare without case,
 * spaces, punctuation or a trailing unit, so "Easting (ft)", "easting_ft" and "EASTING" match alike.
 */
export type ColumnRole = 'x' | 'y' | 'z' | 'depth' | 'lon' | 'lat' | 'id';

const ROLE_NAMES: Record<ColumnRole, string[]> = {
  x: ['x', 'easting', 'east', 'xcoord', 'xcoordinate', 'utmx', 'mapx'],
  y: ['y', 'northing', 'north', 'ycoord', 'ycoordinate', 'utmy', 'mapy'],
  z: ['z', 'elev', 'elevation', 'rl', 'height', 'altitude', 'alt', 'zcoord'],
  depth: ['depth', 'md', 'tvd', 'sampledepth'],
  lon: ['lon', 'long', 'lng', 'longitude'],
  lat: ['lat', 'latitude'],
  id: ['id', 'sampleid', 'sample', 'name', 'pointid', 'station', 'stationid'],
};
const UNIT_SUFFIX = /(ft|feet|m|meters|metres|deg|degrees)$/;

const normalize = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The column of each role the names make clear; a column takes at most one role. */
export function detectRoles(names: readonly string[]): Partial<Record<ColumnRole, string>> {
  const roles: Partial<Record<ColumnRole, string>> = {};
  const taken = new Set<string>();
  for (const role of Object.keys(ROLE_NAMES) as ColumnRole[]) {
    for (const name of names) {
      if (taken.has(name)) continue;
      const n = normalize(name);
      const bare = n.replace(UNIT_SUFFIX, '');
      if (ROLE_NAMES[role].includes(n) || (bare !== n && ROLE_NAMES[role].includes(bare))) {
        roles[role] = name;
        taken.add(name);
        break;
      }
    }
  }
  return roles;
}
