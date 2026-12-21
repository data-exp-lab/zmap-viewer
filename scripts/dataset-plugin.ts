import { copyFileSync, createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import type { Plugin } from 'vite';
import { parseRange } from '../src/data/range.ts';
import { DEFAULT_DATASET_DIR, LAYOUT_FILE, datasetFiles, readLayout, type ResolvedDataset } from './surfaces.config.ts';

/** URL path, under the app's base, at which the dataset directory is served. */
export const DATA_URL_DIR = 'data';

function skippedWarning(dir: string, skipped: ResolvedDataset['skipped']): string {
  return `${dir}: skipped ${skipped.length} file(s) that are not grids the viewer reads:` + skipped.map((s) => `\n  ${s.name}: ${s.error}`).join('');
}

/**
 * Serves the dataset directory (`DATASET` env var, default `.synthetic/`) at `<base>data/` in dev,
 * and copies the files its resolved layout names into `<outDir>/data/` on build. `layout.json` is always
 * the resolved, fully listed layout, whether or not the directory has one.
 */
export function datasetPlugin(): Plugin {
  const dir = resolve(process.env.DATASET ?? DEFAULT_DATASET_DIR);
  let base = '/';
  let outDir = 'dist';
  // The desktop build carries no data: the app serves the folder a person opens.
  let desktop = false;
  return {
    name: 'dataset',
    configResolved(config) {
      base = config.base;
      desktop = config.mode === 'desktop';
      outDir = resolve(config.root, config.build.outDir);
    },
    async configureServer(server) {
      const logger = server.config.logger;
      logger.info(`  dataset: ${dir}`);
      let layoutJson: string | undefined;
      if (existsSync(dir)) {
        const { layout, skipped } = await readLayout(dir);
        if (skipped.length) logger.warn(skippedWarning(dir, skipped));
        layoutJson = JSON.stringify(layout, null, 2) + '\n';
      } else {
        logger.warn(`no dataset at ${dir} (run \`npm run synth\`)`);
      }
      server.middlewares.use(`${base}${DATA_URL_DIR}`, (req, res) => {
        const rel = decodeURIComponent((req.url ?? '/').split('?')[0]).replace(/^\/+/, '');
        res.setHeader('Cache-Control', 'no-store');
        if (rel === LAYOUT_FILE && layoutJson !== undefined) {
          res.setHeader('Content-Type', 'application/json');
          res.end(layoutJson);
          return;
        }
        const file = resolve(dir, rel);
        if (!file.startsWith(dir + sep) || !existsSync(file) || !statSync(file).isFile()) {
          res.statusCode = 404;
          res.end();
          return;
        }
        const ext = extname(file).toLowerCase();
        res.setHeader('Content-Type', ext === '.json' ? 'application/json' : ext === '.tif' || ext === '.tiff' ? 'image/tiff' : ext === '.csv' ? 'text/csv; charset=utf-8' : 'text/plain; charset=utf-8');
        // Range requests let image tiles be read from a large file without fetching all of it.
        const size = statSync(file).size;
        const range = parseRange(req.headers.range, size);
        res.setHeader('Accept-Ranges', 'bytes');
        if (range === 'unsatisfiable') {
          res.statusCode = 416;
          res.setHeader('Content-Range', `bytes */${size}`);
          res.end();
          return;
        }
        if (range) {
          res.statusCode = 206;
          res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
          res.setHeader('Content-Length', String(range.end - range.start + 1));
          createReadStream(file, { start: range.start, end: range.end }).pipe(res);
          return;
        }
        res.setHeader('Content-Length', String(size));
        createReadStream(file).pipe(res);
      });
    },
    async closeBundle() {
      if (desktop) return;
      if (!existsSync(dir)) {
        this.warn(`no dataset at ${dir}; the build has no data (run \`npm run synth\`)`);
        return;
      }
      const { layout, skipped } = await readLayout(dir);
      if (skipped.length) this.warn(skippedWarning(dir, skipped));
      const dest = join(outDir, DATA_URL_DIR);
      mkdirSync(dest, { recursive: true });
      writeFileSync(join(dest, LAYOUT_FILE), JSON.stringify(layout, null, 2) + '\n');
      for (const rel of datasetFiles(layout)) {
        mkdirSync(dirname(join(dest, rel)), { recursive: true });
        copyFileSync(join(dir, rel), join(dest, rel));
      }
    },
  };
}
