/**
 * Synthetic drilled holes for the synthetic dataset: a collar table, lithology intervals whose
 * formation tops are the synthetic surfaces at each hole (so the holes agree with the scene), and a
 * gamma-like log sampled down each hole. All invented; deterministic.
 */
import { sampleGrid } from '../../src/data/grid.ts';
import type { ZmapGrid } from '../../src/data/zmap.ts';

export const HOLE_FILES = { collars: 'holes/collars.csv', lithology: 'holes/lithology.csv', gamma: 'holes/gamma.csv' } as const;

/** Lithology of each formation, shallowest first; the drift above them all. */
const LITHOLOGY = ['Shale', 'Sandstone', 'Limestone', 'Shale', 'Dolomite', 'Sandstone', 'Shale', 'Limestone'];
const DRIFT = 'Glacial drift';
/** Typical gamma response, API units. */
const GAMMA: Record<string, number> = { Shale: 115, Sandstone: 45, Limestone: 25, Dolomite: 18, [DRIFT]: 70 };
const OPERATORS = ['Prairie Energy', 'Wabash Drilling', 'Embarras Exploration'];
const STATUS = ['Producing', 'Plugged', 'Dry', 'Observation'];
const GAMMA_STEP_FT = 10;

/** A small deterministic generator (mulberry32). */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SyntheticHoles {
  files: Record<keyof typeof HOLE_FILES, string>;
  count: number;
}

/**
 * About `across × down` holes on a jittered lattice over the grids, leaving out any where a
 * formation is missing. `toLonLat` takes grid x/y to [lon, lat].
 */
export function makeSyntheticHoles(grids: readonly ZmapGrid[], toLonLat: (xy: [number, number]) => number[], across = 10, down = 8): SyntheticHoles {
  const rand = random(20260417);
  const g = grids[0];
  const collars = ['hole_id,latitude,longitude,elevation_ft,td_ft,operator,year,status'];
  const lithology = ['hole_id,from_ft,to_ft,formation,lithology'];
  const gamma = ['hole_id,depth_ft,gamma_api'];
  let count = 0;
  for (let b = 0; b < down; b++) {
    for (let a = 0; a < across; a++) {
      const x = g.xmin + ((a + 0.5 + (rand() - 0.5) * 0.6) / across) * (g.nx - 1) * g.dx;
      const y = g.ymin + ((b + 0.5 + (rand() - 0.5) * 0.6) / down) * (g.ny - 1) * g.dy;
      const tops = grids.map((grid) => sampleGrid(grid, x, y)?.z);
      const jitter = [rand(), rand(), rand(), rand()];
      if (tops.some((z) => z === undefined)) continue;
      count++;
      const id = `SYN-${String(count).padStart(3, '0')}`;
      const ground = 520 + jitter[0] * 80;
      // Depths below the collar of each formation's top.
      const depths = (tops as number[]).map((z) => ground - z);
      const td = depths[depths.length - 1] + 150 + jitter[1] * 250;
      const [lon, lat] = toLonLat([x, y]);
      const year = 1950 + Math.floor(jitter[2] * 70);
      collars.push(
        [id, lat.toFixed(6), lon.toFixed(6), ground.toFixed(1), td.toFixed(1), OPERATORS[count % OPERATORS.length], year, STATUS[Math.floor(jitter[3] * STATUS.length)]].join(','),
      );
      const units = [{ from: 0, to: depths[0], formation: 'Drift', lith: DRIFT }];
      depths.forEach((d, k) => units.push({ from: d, to: k + 1 < depths.length ? depths[k + 1] : td, formation: `Layer ${k + 1}`, lith: LITHOLOGY[k] }));
      for (const u of units) {
        if (u.to > u.from) lithology.push([id, u.from.toFixed(1), u.to.toFixed(1), u.formation, u.lith].join(','));
      }
      // Gamma follows the lithology, with noise and a 20 ft blend across each boundary.
      let k = 0;
      for (let d = 0; d <= td; d += GAMMA_STEP_FT) {
        while (k + 1 < units.length && d >= units[k + 1].from) k++;
        const here = GAMMA[units[k].lith];
        const next = k + 1 < units.length ? GAMMA[units[k + 1].lith] : here;
        const blend = k + 1 < units.length ? Math.max(0, 1 - (units[k + 1].from - d) / 20) * 0.5 : 0;
        const value = here + (next - here) * blend + (rand() - 0.5) * 16;
        gamma.push([id, d, value.toFixed(1)].join(','));
      }
    }
  }
  return {
    files: { collars: collars.join('\n') + '\n', lithology: lithology.join('\n') + '\n', gamma: gamma.join('\n') + '\n' },
    count,
  };
}
