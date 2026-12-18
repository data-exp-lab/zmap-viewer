/**
 * The person's preferences: how the viewer behaves and what a newly opened dataset starts with.
 * They are kept in this browser (localStorage), not in the viewer document: a saved view or a
 * shared link carries the document, never these. Read back through {@link readPreferences},
 * which keeps what is valid and puts defaults in place of the rest.
 */
import { type ColormapName, COLORMAPS, DEFAULT_COLORMAP } from '@data-exp-lab/layers';
import { DEFAULT_VE, emptyDocument, VE_RANGE, type ViewerDocument } from './model/document';
import { readOverrides, type BindingOverrides } from './commands/bindings';

/** `map`: the ground stays level and you look around it (@data-exp-lab/navigation). `trackball`: vtk.js's free rotation. */
export type NavigationMode = 'map' | 'trackball';

export interface Preferences {
  /** How the mouse moves the camera. */
  navigation: NavigationMode;
  /** Multiplies flying and zooming speed; 1 is the standard. */
  moveSpeed: number;
  /** Show the minimap. */
  minimap: boolean;
  /** Show the compass, tilt and navigation buttons. */
  navControls: boolean;
  /** What a dataset opened without a saved view starts with. */
  defaults: {
    verticalExaggeration: number;
    colorMode: 'unit' | 'elevation';
    colormap: ColormapName;
  };
  /** The side panel open last, or null for none. */
  sidePanel: string | null;
  /** Width of the side panel, CSS pixels. */
  sideWidth: number;
  /** Height of the bottom dock, as a fraction of the window. */
  dockHeight: number;
  /** Ids of plugins turned off. */
  disabledPlugins: string[];
  /** Changes to the default key and button bindings: trigger to command id, null to unbind. */
  bindings: BindingOverrides;
}

export const MOVE_SPEED_RANGE: [number, number] = [0.25, 4];
export const SIDE_WIDTH_RANGE: [number, number] = [220, 560];
export const DOCK_HEIGHT_RANGE: [number, number] = [0.15, 0.8];

export const DEFAULT_PREFERENCES: Readonly<Preferences> = {
  navigation: 'map',
  moveSpeed: 1,
  minimap: true,
  navControls: true,
  defaults: { verticalExaggeration: DEFAULT_VE, colorMode: 'unit', colormap: DEFAULT_COLORMAP },
  sidePanel: 'layers',
  sideWidth: 288,
  dockHeight: 0.4,
  disabledPlugins: [],
  bindings: {},
};

export const PREFERENCES_KEY = 'zmap-viewer:preferences';
/** Where the navigation mode was kept before preferences were. */
const LEGACY_NAVIGATION_KEY = 'zmap-viewer:navigation';

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const clamp = (v: unknown, [lo, hi]: [number, number], fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const oneOf = <T extends string>(v: unknown, options: readonly T[], fallback: T): T => (options.includes(v as T) ? (v as T) : fallback);

/** Preferences from untrusted JSON, such as what localStorage held: anything invalid gets its default. */
export function readPreferences(value: unknown): Preferences {
  const d = DEFAULT_PREFERENCES;
  const v = isObject(value) ? value : {};
  const defaults = isObject(v.defaults) ? v.defaults : {};
  const sidePanel = v.sidePanel === null || (typeof v.sidePanel === 'string' && v.sidePanel.length <= 64) ? v.sidePanel : d.sidePanel;
  return {
    navigation: oneOf(v.navigation, ['map', 'trackball'], d.navigation),
    moveSpeed: clamp(v.moveSpeed, MOVE_SPEED_RANGE, d.moveSpeed),
    minimap: bool(v.minimap, d.minimap),
    navControls: bool(v.navControls, d.navControls),
    defaults: {
      verticalExaggeration: Math.round(clamp(defaults.verticalExaggeration, VE_RANGE, d.defaults.verticalExaggeration)),
      colorMode: oneOf(defaults.colorMode, ['unit', 'elevation'], d.defaults.colorMode),
      colormap: oneOf(defaults.colormap, COLORMAPS, d.defaults.colormap),
    },
    sidePanel,
    sideWidth: Math.round(clamp(v.sideWidth, SIDE_WIDTH_RANGE, d.sideWidth)),
    dockHeight: clamp(v.dockHeight, DOCK_HEIGHT_RANGE, d.dockHeight),
    disabledPlugins: Array.isArray(v.disabledPlugins)
      ? [...new Set(v.disabledPlugins.filter((id): id is string => typeof id === 'string' && id.length <= 64))].slice(0, 100)
      : [],
    bindings: readOverrides(v.bindings),
  };
}

export function loadPreferences(storage: Pick<Storage, 'getItem'> = localStorage): Preferences {
  let stored: unknown = null;
  try {
    stored = JSON.parse(storage.getItem(PREFERENCES_KEY) ?? 'null');
  } catch {
    stored = null;
  }
  if (stored === null && storage.getItem(LEGACY_NAVIGATION_KEY) === 'trackball') stored = { navigation: 'trackball' };
  return readPreferences(stored);
}

export function savePreferences(p: Preferences, storage: Pick<Storage, 'setItem'> = localStorage): void {
  try {
    storage.setItem(PREFERENCES_KEY, JSON.stringify(p));
  } catch {
    // Storage full or blocked (a private window): preferences last for this page only.
  }
}

/** The document a dataset opened without a saved view starts from. */
export function startingDocument(p: Preferences): ViewerDocument {
  const doc = emptyDocument();
  return { ...doc, scene: { ...doc.scene, ...p.defaults } };
}
