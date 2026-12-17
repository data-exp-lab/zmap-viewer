// Fails the desktop build if the renderer output holds dataset files. The desktop app must never
// ship data: the dataset plugin skips its copy in --mode desktop, and this checks that it did.
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../build/', import.meta.url));
const bad = [];
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    const rel = relative(root, p);
    if (e.isDirectory()) {
      if (rel === join('renderer', 'data')) bad.push(rel + '/');
      else walk(p);
    } else if (/^layout\.json$|\.(prj|dat|grd|zmap|zmp|tif|tiff)$/i.test(e.name)) {
      bad.push(rel);
    }
  }
};
walk(root);
if (bad.length) {
  console.error(`desktop build contains data files; refusing to package:\n  ${bad.join('\n  ')}`);
  process.exit(1);
}
console.log('desktop build: no data files');
