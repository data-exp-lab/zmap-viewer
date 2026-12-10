import { copyFileSync, createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import type { Plugin } from 'vite';
import { DEFAULT_DATASET_DIR, LAYOUT_FILE, gridPath, readLayout } from './surfaces.config.ts';

/** URL path, under the app's base, at which the dataset directory is served. */
export const DATA_URL_DIR = 'data';

/** Files of the dataset the viewer may read, relative to its directory. */
function datasetFiles(dir: string): string[] {
  const layout = readLayout(dir);
  return [LAYOUT_FILE, layout.prjPath, ...layout.surfaces.map((s) => gridPath(layout, s))];
}

/**
 * Serves the dataset directory (`DATASET` env var, default `.synthetic/`) at `<base>data/` in dev,
 * and copies the files its layout.json names into `<outDir>/data/` on build.
 */
export function datasetPlugin(): Plugin {
  const dir = resolve(process.env.DATASET ?? DEFAULT_DATASET_DIR);
  let base = '/';
  let outDir = 'dist';
  return {
    name: 'dataset',
    configResolved(config) {
      base = config.base;
      outDir = resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.config.logger.info(`  dataset: ${dir}`);
      server.middlewares.use(`${base}${DATA_URL_DIR}`, (req, res) => {
        const rel = decodeURIComponent((req.url ?? '/').split('?')[0]).replace(/^\/+/, '');
        const file = resolve(dir, rel);
        if (!file.startsWith(dir + sep) || !existsSync(file) || !statSync(file).isFile()) {
          res.statusCode = 404;
          res.end();
          return;
        }
        res.setHeader('Content-Type', extname(file) === '.json' ? 'application/json' : 'text/plain; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      if (!existsSync(join(dir, LAYOUT_FILE))) {
        this.warn(`no dataset at ${dir}; the build has no data (run \`npm run synth\`)`);
        return;
      }
      for (const rel of datasetFiles(dir)) {
        const dest = join(outDir, DATA_URL_DIR, rel);
        mkdirSync(dirname(dest), { recursive: true });
        copyFileSync(join(dir, rel), dest);
      }
    },
  };
}
