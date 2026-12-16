// Fails unless a build's data/ directory holds exactly the default synthetic dataset. Run before
// publishing a build anywhere public, e.g. `tsx scripts/check-synthetic-build.ts dist`.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DATA_URL_DIR } from './dataset-plugin.ts';
import { compareBuildData } from './lib/syntheticBuild.ts';
import { makeSynthetic } from './lib/synthetic.ts';

const outDir = resolve(process.argv[2] ?? 'dist');
const reference = mkdtempSync(join(tmpdir(), 'zmap-viewer-reference-'));
try {
  makeSynthetic(reference);
  const problems = await compareBuildData(join(outDir, DATA_URL_DIR), reference);
  if (problems.length) {
    console.error(`${outDir} does not contain only the default synthetic dataset:\n  ${problems.join('\n  ')}`);
    process.exitCode = 1;
  } else {
    console.log(`${outDir}: data matches the default synthetic dataset`);
  }
} finally {
  rmSync(reference, { recursive: true, force: true });
}
