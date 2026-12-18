import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES, loadPreferences, PREFERENCES_KEY, readPreferences, savePreferences, startingDocument } from './settings';

const storage = (items: Record<string, string> = {}) => ({
  items,
  getItem: (k: string) => items[k] ?? null,
  setItem: (k: string, v: string) => void (items[k] = v),
});

describe('preferences', () => {
  it('defaults anything missing or invalid', () => {
    expect(readPreferences(null)).toEqual(DEFAULT_PREFERENCES);
    expect(readPreferences('nonsense')).toEqual(DEFAULT_PREFERENCES);
    const p = readPreferences({
      navigation: 'orbit',
      moveSpeed: 99,
      minimap: 'yes',
      defaults: { verticalExaggeration: 0, colorMode: 'elevation', colormap: 'not-a-map' },
      sideWidth: 10,
      dockHeight: 0.5,
      sidePanel: 7,
      disabledPlugins: ['python', 3, 'python'],
      bindings: { 'key:$mod+KeyJ': 'command-palette', 'spacemouse:2': null, 'key:bad key': 'x' },
    });
    expect(p.navigation).toBe('map');
    expect(p.moveSpeed).toBe(4);
    expect(p.minimap).toBe(true);
    expect(p.defaults).toEqual({ verticalExaggeration: 1, colorMode: 'elevation', colormap: DEFAULT_PREFERENCES.defaults.colormap });
    expect(p.sideWidth).toBe(220);
    expect(p.dockHeight).toBe(0.5);
    expect(p.sidePanel).toBe('layers');
    expect(p.disabledPlugins).toEqual(['python']);
    expect(p.bindings).toEqual({ 'key:$mod+KeyJ': 'command-palette', 'spacemouse:2': null });
  });

  it('keeps a closed side panel', () => {
    expect(readPreferences({ sidePanel: null }).sidePanel).toBeNull();
  });

  it('round-trips through storage', () => {
    const s = storage();
    const p = { ...DEFAULT_PREFERENCES, navigation: 'trackball' as const, moveSpeed: 2 };
    savePreferences(p, s);
    expect(JSON.parse(s.items[PREFERENCES_KEY]).moveSpeed).toBe(2);
    expect(loadPreferences(s)).toEqual(p);
  });

  it('survives broken JSON and takes the older navigation setting', () => {
    expect(loadPreferences(storage({ [PREFERENCES_KEY]: '{' }))).toEqual(DEFAULT_PREFERENCES);
    expect(loadPreferences(storage({ 'zmap-viewer:navigation': 'trackball' })).navigation).toBe('trackball');
  });

  it('starts a document from the defaults', () => {
    const doc = startingDocument({ ...DEFAULT_PREFERENCES, defaults: { verticalExaggeration: 10, colorMode: 'elevation', colormap: DEFAULT_PREFERENCES.defaults.colormap } });
    expect(doc.scene.verticalExaggeration).toBe(10);
    expect(doc.scene.colorMode).toBe('elevation');
    expect(doc.camera).toBeNull();
  });
});
