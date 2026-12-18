/**
 * Keeps packages/ honest, so each can be published or moved to its own repository as it is:
 * - a package imports only its own files, and other packages it declares in package.json (tests
 *   may also use vitest and Node built-ins);
 * - an optional peer dependency (vtk.js) is imported only under the subpath that exports it
 *   (src/vtk/ for "./vtk"), and nothing else in the package reaches into that subpath;
 * - relative imports name the file (`./grid.ts`), so packages also load in Node-side scripts;
 * - the application uses packages only through their exports, never by path.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '..');
const PACKAGES = join(ROOT, 'packages');

interface Manifest {
  name: string;
  version: string;
  exports: Record<string, string>;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

function files(dir: string, test: (f: string) => boolean): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : files(path, test);
    return test(path) ? [path] : [];
  });
}

/** Module specifiers of static imports, re-exports and dynamic imports. */
function specifiers(source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(/(?:^|\n)\s*(?:import|export)\b[^'"]*?from\s*['"]([^'"]+)['"]/g)) out.push(m[1]);
  for (const m of source.matchAll(/(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g)) out.push(m[1]);
  for (const m of source.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) out.push(m[1]);
  return out;
}

const packageName = (spec: string): string => (spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]);

const packages = readdirSync(PACKAGES)
  .filter((d) => existsSync(join(PACKAGES, d, 'package.json')))
  .map((dir) => ({ dir: join(PACKAGES, dir), manifest: JSON.parse(readFileSync(join(PACKAGES, dir, 'package.json'), 'utf8')) as Manifest }));
const names = new Set(packages.map((p) => p.manifest.name));

describe('packages', () => {
  it('exist', () => {
    expect(packages.length).toBeGreaterThan(0);
  });

  for (const { dir, manifest } of packages) {
    describe(manifest.name, () => {
      const sources = files(join(dir, 'src'), (f) => f.endsWith('.ts'));
      // A types-only package (@types/geojson) declares the module it describes (geojson).
      const declared = new Set(
        [...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.peerDependencies ?? {})].map((n) => n.replace(/^@types\/(?:(.+)__)?(.+)$/, (_, scope, rest) => (scope ? `@${scope}/${rest}` : rest))),
      );
      const optional = new Set(Object.entries(manifest.peerDependenciesMeta ?? {}).filter(([, m]) => m.optional).map(([n]) => n));
      // Directories of subpath exports ("./vtk": "./src/vtk/index.ts" gives src/vtk/).
      const subpathDirs = Object.entries(manifest.exports)
        .filter(([key]) => key !== '.')
        .map(([, target]) => dirname(resolve(dir, target)))
        .filter((d) => d !== join(dir, 'src'));
      const inSubpath = (f: string) => subpathDirs.some((d) => f.startsWith(d + sep));

      it('exports files that exist', () => {
        for (const target of Object.values(manifest.exports)) expect(existsSync(resolve(dir, target)), target).toBe(true);
      });

      it('depends on sibling packages at their current versions', () => {
        for (const p of packages) {
          const wanted = manifest.dependencies?.[p.manifest.name];
          if (wanted !== undefined) expect(wanted, p.manifest.name).toBe(p.manifest.version);
        }
      });

      it('imports only its own files and declared packages', () => {
        const problems: string[] = [];
        for (const file of sources) {
          const where = relative(ROOT, file);
          for (const spec of specifiers(readFileSync(file, 'utf8'))) {
            if (spec.startsWith('.')) {
              const target = resolve(dirname(file), spec);
              if (!target.startsWith(dir + sep)) problems.push(`${where}: ${spec} leaves the package`);
              else if (!/\.(ts|json)$/.test(spec)) problems.push(`${where}: ${spec} needs its extension`);
              else if (!inSubpath(file) && inSubpath(target)) problems.push(`${where}: ${spec} reaches into a subpath export`);
              continue;
            }
            const name = packageName(spec);
            if (file.endsWith('.test.ts') && name === 'vitest') continue;
            if (spec.startsWith('node:')) {
              if (!file.endsWith('.test.ts')) problems.push(`${where}: ${spec} (packages run in browsers)`);
            } else if (!declared.has(name)) problems.push(`${where}: ${spec} is not in package.json`);
            else if (optional.has(name) && !inSubpath(file)) problems.push(`${where}: optional ${name} outside a subpath export`);
          }
        }
        expect(problems).toEqual([]);
      });
    });
  }
});

describe('the application', () => {
  it('uses packages through their exports only', () => {
    const appFiles = [
      ...files(join(ROOT, 'src'), (f) => /\.(ts|vue)$/.test(f)),
      ...files(join(ROOT, 'desktop', 'src'), (f) => f.endsWith('.ts')),
      ...files(join(ROOT, 'scripts'), (f) => f.endsWith('.ts') && !f.endsWith('packageBoundaries.test.ts')),
    ];
    const problems: string[] = [];
    for (const file of appFiles) {
      for (const spec of specifiers(readFileSync(file, 'utf8'))) {
        const where = relative(ROOT, file);
        if (spec.startsWith('.') && resolve(dirname(file), spec).startsWith(PACKAGES + sep)) problems.push(`${where}: ${spec}`);
        if (names.has(packageName(spec))) {
          const pkg = packages.find((p) => p.manifest.name === packageName(spec))!;
          const sub = '.' + spec.slice(packageName(spec).length);
          if (!(sub in pkg.manifest.exports)) problems.push(`${where}: ${spec} is not exported`);
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
