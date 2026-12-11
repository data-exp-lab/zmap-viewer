/** Rebuilds the committed Illinois 3DEP EPT project index. Needs the network. */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { toProjectEntry, type BoundaryFeature } from '../src/remote/ept/index.ts';

const INDEX_URL = 'https://raw.githubusercontent.com/hobu/usgs-lidar/master/boundaries/resources.geojson';
const OUT_PATH = resolve(import.meta.dirname, '../src/remote/ept/il-index.json');

const { values: args } = parseArgs({ options: { 'allow-missing-year': { type: 'boolean', default: false } } });

const res = await fetch(INDEX_URL, { signal: AbortSignal.timeout(120_000) });
if (!res.ok) throw new Error(`Failed to load ${INDEX_URL}: HTTP ${res.status}`);
const index = (await res.json()) as { features: BoundaryFeature[] };
const features = index.features.filter((f) => f.properties.name?.startsWith('IL_'));

const checked = await Promise.all(
  features.map(async (feature) => {
    const head = await fetch(feature.properties.url, { method: 'HEAD', signal: AbortSignal.timeout(60_000) });
    return { feature, status: head.status };
  }),
);
for (const { feature, status } of checked) {
  if (status !== 200) console.warn(`Dropped ${feature.properties.name}: HTTP ${status} for ${feature.properties.url}`);
}
const projects = checked
  .filter(({ status }) => status === 200)
  .map(({ feature }) => toProjectEntry(feature))
  .sort((a, b) => a.name.localeCompare(b.name, 'en'));
if (projects.length === 0) throw new Error('No Illinois projects found; the index was not written');

const missingYear = projects.filter((p) => p.year === null).map((p) => p.name);
if (missingYear.length > 0) {
  console.warn(`No year in: ${missingYear.join(', ')}`);
  if (!args['allow-missing-year']) {
    throw new Error('Some names have no year; the index was not written (--allow-missing-year writes it anyway)');
  }
}

writeFileSync(OUT_PATH, `[\n${projects.map((p) => JSON.stringify(p)).join(',\n')}\n]\n`);
console.table(projects.map(({ name, year, points, polygon }) => ({ name, year, points, parts: polygon.length })));
console.log(`Wrote ${projects.length} projects to ${OUT_PATH}`);
