import { describe, expect, it } from 'vitest';
import { join, resolve } from 'node:path';
import { candidateDirs, fingerprint, MAX_SCENE_BYTES, missingSurfaces, readScene, sceneText, SCENE_FORMAT } from './scene';

const root = resolve('/home/someone/project');
const dataDir = join(root, 'data', 'surfaces');
const scenePath = join(root, 'scenes', 'north.zmapscene');
const fp = fingerprint('{"surfaces":[]}', ['b', 'a']);
const view = JSON.stringify({ version: 1, scene: { verticalExaggeration: 40 } });

describe('sceneText and readScene', () => {
  it('round-trips the view and points at the dataset both ways', () => {
    const text = sceneText(view, { dir: dataDir, fingerprint: fp }, scenePath);
    const scene = JSON.parse(text);
    expect(scene.format).toBe(SCENE_FORMAT);
    expect(scene.dataset.relativePath).toBe('../data/surfaces');
    expect(scene.dataset.path).toBe(dataDir);
    expect(fp.surfaceIds).toEqual(['a', 'b']);

    const back = readScene(text);
    expect(JSON.parse(back.viewJson)).toEqual(JSON.parse(view));
    expect(back.dataset?.fingerprint).toEqual(fp);
  });

  it('saves a scene without a dataset', () => {
    expect(readScene(sceneText(view, null, scenePath)).dataset).toBeNull();
  });

  it('opens a plain saved view as a scene without a dataset', () => {
    expect(readScene(view)).toEqual({ viewJson: view, dataset: null });
  });

  it('rejects malformed or oversized scene files', () => {
    const good = JSON.parse(sceneText(view, { dir: dataDir, fingerprint: fp }, scenePath));
    const bad = (patch: (s: typeof good) => void): string => {
      const s = structuredClone(good);
      patch(s);
      return JSON.stringify(s);
    };
    expect(() => readScene('nope')).toThrow(/JSON/);
    expect(() => readScene('[]')).toThrow(/not a scene/);
    expect(() => readScene(bad((s) => (s.version = 2)))).toThrow(/version/);
    expect(() => readScene(bad((s) => (s.extra = 1)))).toThrow(/unknown key/);
    expect(() => readScene(bad((s) => (s.view = 'x')))).toThrow(/view/);
    expect(() => readScene(bad((s) => (s.dataset.path = 'relative/path')))).toThrow(/absolute/);
    expect(() => readScene(bad((s) => (s.dataset.path = '/a\0b')))).toThrow(/absolute/);
    expect(() => readScene(bad((s) => (s.dataset.fingerprint.layoutSha256 = 'zz')))).toThrow(/layoutSha256/);
    expect(() => readScene(bad((s) => (s.dataset.fingerprint.surfaceIds = [1])))).toThrow(/surfaceIds/);
    expect(() => readScene(' '.repeat(MAX_SCENE_BYTES + 1))).toThrow(/larger/);
  });
});

describe('candidateDirs', () => {
  it('tries the path relative to the scene first, then the saved one', () => {
    const pointer = readScene(sceneText(view, { dir: dataDir, fingerprint: fp }, scenePath)).dataset!;
    const moved = resolve('/mnt/copy/project/scenes/north.zmapscene');
    expect(candidateDirs(pointer, moved)).toEqual([resolve('/mnt/copy/project/data/surfaces'), dataDir]);
    expect(candidateDirs(pointer, scenePath)).toEqual([dataDir]);
  });

  it('accepts Windows separators in the relative path', () => {
    const pointer = { path: dataDir, relativePath: '..\\data\\surfaces', fingerprint: fp };
    expect(candidateDirs(pointer, scenePath)[0]).toBe(dataDir);
  });
});

describe('missingSurfaces', () => {
  it('lists surfaces the folder no longer has', () => {
    expect(missingSurfaces(fp, fingerprint('changed', ['a', 'b', 'c']))).toEqual([]);
    expect(missingSurfaces(fp, fingerprint('x', ['a']))).toEqual(['b']);
  });
});
