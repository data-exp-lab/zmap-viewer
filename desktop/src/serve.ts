import { extname, resolve, sep } from 'node:path';

/** The app's origin: the renderer and the open dataset are served under it, so the page needs no file access. */
export const APP_ORIGIN = 'app://bundle';
/** Where the renderer expects the dataset: `<base>data/`, with base `./`. */
export const DATA_PREFIX = '/data/';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

/** Content type by extension; anything else (grids, .prj) as text, as the dev server serves them. */
export function contentType(path: string): string {
  return TYPES[extname(path).toLowerCase()] ?? 'text/plain; charset=utf-8';
}

/** Percent-decodes a URL path once; null if it is malformed. */
export function decodePath(pathname: string): string | null {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return null;
  }
}

/**
 * The file under `root` that path `rel` names, or null if it would leave `root`. Give it the
 * decoded path ({@link decodePath}), so encoded separators and `..` are caught too.
 */
export function fileUnder(root: string, rel: string | null): string | null {
  if (rel === null || rel.includes('\0')) return null;
  const base = resolve(root);
  const file = resolve(base, '.' + sep + rel.replace(/^[/\\]+/, ''));
  return file.startsWith(base + sep) ? file : null;
}

export type Route = { kind: 'renderer'; path: string } | { kind: 'layout' } | { kind: 'data'; path: string } | { kind: 'none' };

/** What a request to the app's origin is for. Only `app://bundle/...` is served. */
export function route(url: string): Route {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { kind: 'none' };
  }
  if (`${u.protocol}//${u.host}` !== APP_ORIGIN) return { kind: 'none' };
  const path = u.pathname === '/' ? '/index.html' : u.pathname;
  if (path === `${DATA_PREFIX}layout.json`) return { kind: 'layout' };
  if (path.startsWith(DATA_PREFIX)) return { kind: 'data', path: path.slice(DATA_PREFIX.length) };
  return { kind: 'renderer', path };
}
