import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { DEFAULT_DATASET_DIR } from './surfaces.config.ts';
import { DEFAULT_SPACING_FT, makeSynthetic } from './lib/synthetic.ts';

const { values: args } = parseArgs({
  options: {
    out: { type: 'string', default: DEFAULT_DATASET_DIR },
    nx: { type: 'string', default: '80' },
    ny: { type: 'string', default: '95' },
    spacing: { type: 'string', default: String(DEFAULT_SPACING_FT) },
  },
});
const outDir = resolve(args.out!);

const summary = makeSynthetic(outDir, {
  nx: Number(args.nx),
  ny: Number(args.ny),
  spacing: Number(args.spacing),
});

console.table(
  Object.entries(summary.grids).map(([file, g]) => ({
    file,
    size: `${g.nx}x${g.ny}`,
    'zmin (ft)': Math.round(g.zmin),
    'zmax (ft)': Math.round(g.zmax),
    '% empty': ((100 * g.nullCount) / (g.nx * g.ny)).toFixed(1),
  })),
);
console.log(`Wrote synthetic dataset to ${outDir}`);
