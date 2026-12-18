/**
 * Synthetic samples for the synthetic dataset: a table of points between the first and last
 * synthetic surfaces, one per row, with several channels: two assays that rise toward an invented
 * anomaly, a density, and the lithology of the formation each sample falls in (the same as the
 * synthetic holes'). Scene x/y in the grids' unit, elevation in feet. All invented; deterministic.
 */
import { sampleGrid, type ZmapGrid } from '@data-exp-lab/formats';
import { LITHOLOGY, random } from './syntheticHoles.ts';

export const SAMPLES_FILE = 'points/samples.csv';

const DENSITY: Record<string, number> = { Shale: 2.45, Sandstone: 2.3, Limestone: 2.6, Dolomite: 2.8 };

/** About `count` samples; fewer where a formation is missing. */
export function makeSyntheticSamples(grids: readonly ZmapGrid[], count = 4000): { text: string; rows: number } {
  const rand = random(20261218);
  const normal = (): number => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
  const g = grids[0];
  const width = (g.nx - 1) * g.dx;
  const height = (g.ny - 1) * g.dy;
  // The anomaly: a blob two thirds across and one third up, a fifth of the grid wide.
  const [ax, ay, ar] = [g.xmin + 0.66 * width, g.ymin + 0.33 * height, 0.2 * Math.min(width, height)];
  const lines = ['sample_id,x,y,z,Au_ppb,Cu_ppm,density_gcc,lithology'];
  let rows = 0;
  for (let k = 0; k < count; k++) {
    const x = g.xmin + rand() * width;
    const y = g.ymin + rand() * height;
    const tops = grids.map((grid) => sampleGrid(grid, x, y)?.z);
    const t = rand();
    if (tops.some((z) => z === undefined)) continue;
    const zs = tops as number[];
    const z = zs[0] + t * (zs[zs.length - 1] - zs[0]);
    let layer = 0;
    while (layer + 1 < zs.length && (z - zs[layer + 1]) * Math.sign(zs[0] - zs[zs.length - 1]) <= 0) layer++;
    const lith = LITHOLOGY[layer % LITHOLOGY.length];
    const near = Math.exp(-((x - ax) ** 2 + (y - ay) ** 2) / (2 * ar * ar));
    const au = Math.exp(1 + 0.8 * normal() + 4 * near);
    const cu = Math.exp(3 + 0.5 * normal() + 2 * near + 0.3 * Math.log(au));
    const density = DENSITY[lith] + 0.05 * normal();
    // A few gaps, as assay tables have.
    const auCell = rand() < 0.03 ? '' : au.toFixed(1);
    rows++;
    lines.push(`SMP-${String(rows).padStart(5, '0')},${x.toFixed(1)},${y.toFixed(1)},${z.toFixed(1)},${auCell},${cu.toFixed(1)},${density.toFixed(3)},${lith}`);
  }
  return { text: lines.join('\n') + '\n', rows };
}
