/** Rebuilds the committed county and state boundary lines from Census cartographic boundary files. Needs the network. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { unzipSync } from 'fflate';
import type { FeatureCollection, Geometry } from 'geojson';
import { read } from 'shapefile';
import { DEFAULT_STATEFP, buildBoundaries } from './lib/boundaries.ts';

const DEFAULT_YEAR = 2024;
const OUT_PATH = resolve(import.meta.dirname, '../src/scene/boundaries/il-boundaries.json');

const { values: args } = parseArgs({
  options: {
    year: { type: 'string', default: String(DEFAULT_YEAR) },
    states: { type: 'string', default: DEFAULT_STATEFP.join(',') },
  },
});
const year = Number(args.year);
if (!Number.isInteger(year)) throw new Error(`--year must be an integer, got ${args.year}`);
const statefp = args.states.split(',').map((s) => s.trim());

const baseUrl = `https://www2.census.gov/geo/tiger/GENZ${year}/shp/`;

async function loadShapefile(name: string): Promise<FeatureCollection<Geometry, Record<string, unknown>>> {
  const url = `${baseUrl}${name}.zip`;
  console.log(`Downloading ${url}`);
  const res = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!res.ok) throw new Error(`Failed to load ${url}: HTTP ${res.status}`);
  const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
  const shp = files[`${name}.shp`];
  const dbf = files[`${name}.dbf`];
  if (!shp || !dbf) throw new Error(`${url} has no ${name}.shp or .dbf (found: ${Object.keys(files).join(', ')})`);
  return (await read(shp, dbf, { encoding: 'utf-8' })) as FeatureCollection<Geometry, Record<string, unknown>>;
}

const states = await loadShapefile(`cb_${year}_us_state_500k`);
const counties = await loadShapefile(`cb_${year}_us_county_500k`);

// NAD83 lon/lat; the viewer treats it as WGS84 (about 1 m off).
const out = buildBoundaries(states, counties, {
  source: `US Census Bureau cartographic boundary files, 1:500,000 (cb_${year}_us_state_500k, cb_${year}_us_county_500k), ${baseUrl}`,
  vintage: year,
  statefp,
});
if (out.state.length === 0 || out.county.length === 0) {
  throw new Error(`Empty output (state lines: ${out.state.length}, county lines: ${out.county.length}); nothing written`);
}

const json = JSON.stringify(out);
mkdirSync(dirname(OUT_PATH), { recursive: true });
writeFileSync(OUT_PATH, `${json}\n`);

const points = (lines: unknown[][]) => lines.reduce((n, l) => n + l.length, 0);
console.log(`States: ${statefp.join(', ')}`);
console.log(`State lines: ${out.state.length} (${points(out.state)} points)`);
console.log(`County lines: ${out.county.length} (${points(out.county)} points)`);
console.log(`Wrote ${(json.length / 1024 / 1024).toFixed(2)} MB to ${OUT_PATH}`);
