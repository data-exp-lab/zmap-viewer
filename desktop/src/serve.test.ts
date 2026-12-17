import { describe, expect, it } from 'vitest';
import { join, resolve } from 'node:path';
import { contentType, decodePath, fileUnder, isAppUrl, route } from './serve';

const root = resolve('/srv/dataset');

describe('fileUnder', () => {
  it('resolves paths inside the root', () => {
    expect(fileUnder(root, '/grids/a.dat')).toBe(join(root, 'grids', 'a.dat'));
    expect(fileUnder(root, decodePath('a%20b.dat'))).toBe(join(root, 'a b.dat'));
    expect(fileUnder(root, decodePath('100%25.dat'))).toBe(join(root, '100%.dat'));
  });

  it('refuses anything that leaves it', () => {
    for (const p of ['/../secret', '..%2Fsecret', '%2e%2e/secret', '/grids/../../secret', '/', '', '%00', '%E0%A4%A']) {
      expect(fileUnder(root, decodePath(p)), p).toBeNull();
    }
  });
});

describe('route', () => {
  it('splits the renderer, the layout and dataset files', () => {
    expect(route('app://bundle/')).toEqual({ kind: 'renderer', path: '/index.html' });
    expect(route('app://bundle/assets/x.js?v=1')).toEqual({ kind: 'renderer', path: '/assets/x.js' });
    expect(route('app://bundle/data/layout.json')).toEqual({ kind: 'layout' });
    expect(route('app://bundle/data/grids/a.dat')).toEqual({ kind: 'data', path: 'grids/a.dat' });
  });

  it('serves nothing for other hosts or schemes', () => {
    expect(route('app://other/index.html').kind).toBe('none');
    expect(route('https://bundle/index.html').kind).toBe('none');
    expect(route('not a url').kind).toBe('none');
  });
});

describe('isAppUrl', () => {
  it('matches only the app origin', () => {
    expect(new URL('app://bundle/').origin).toBe('null');
    expect(isAppUrl('app://bundle/')).toBe(true);
    expect(isAppUrl('app://bundle/index.html#x')).toBe(true);
    expect(isAppUrl('app://other/')).toBe(false);
    expect(isAppUrl('https://bundle/')).toBe(false);
    expect(isAppUrl('file:///index.html')).toBe(false);
    expect(isAppUrl('::')).toBe(false);
  });
});

describe('contentType', () => {
  it('types what the renderer loads and treats data as text', () => {
    expect(contentType('x.JS')).toMatch(/javascript/);
    expect(contentType('x.wasm')).toBe('application/wasm');
    expect(contentType('grid.dat')).toMatch(/^text\/plain/);
  });
});
