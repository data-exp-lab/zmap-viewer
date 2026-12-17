import { FLAT_TARGET_ID } from '../scene/boundaries/drape';
import { COLORMAPS, DEFAULT_COLORMAP, type ColormapName } from './colormaps';
import { isCameraState, isNum, isObject, type CameraState } from './camera';

/**
 * Everything a person sets in the viewer, as plain JSON: what is shown and how, and the camera.
 * It holds no data and nothing derived from data (loaded points, legends, fetch progress): each
 * viewer derives those itself. `schemas/viewer-document.schema.json` describes the same shape.
 */
export interface ViewerDocument {
  v: 1;
  scene: SceneSettings;
  /** By surface id. */
  surfaces: Record<string, SurfaceSettings>;
  boundaries: BoundarySettings;
  /** By remote source id. */
  remote: Record<string, RemoteSettings>;
  /** In the domain frame (see `camera.ts`); null until the scene has a view. */
  camera: CameraState | null;
}

export type ColorMode = 'unit' | 'elevation';

export interface SceneSettings {
  verticalExaggeration: number;
  colorMode: ColorMode;
  colormap: ColormapName;
  /** Shown surfaces join the shared color scale of the shown remote layers. */
  surfacesShareScale: boolean;
}

export interface SurfaceSettings {
  visible: boolean;
  opacity: number;
}

export interface LineSettings {
  visible: boolean;
  /** `#rrggbb` */
  color: string;
  /** Pixels. */
  width: number;
}

export interface BoundarySettings {
  state: LineSettings;
  county: LineSettings;
  /** A surface id, or the flat plane's id; null for the default (the flat plane). */
  drapeTarget: string | null;
}

export type RemoteSettingValue = number | boolean;

export interface RemoteSettings {
  visible: boolean;
  /** Draw the area the source would fetch for the current view. */
  outline: boolean;
  pointSize: number;
  opacity: number;
  colormap: ColormapName;
  /** The source's own settings, by key (see `RemoteSource.settingsSchema`). */
  settings: Record<string, RemoteSettingValue>;
}

/** A change to one value: `path` names nested keys from the document root. */
export interface Change {
  path: string[];
  value: unknown;
}

export const DEFAULT_VE = 25;
export const DEFAULT_POINT_SIZE = 2;
export const VE_RANGE: [number, number] = [1, 100];
export const LINE_WIDTH_RANGE: [number, number] = [1, 8];
export const POINT_SIZE_RANGE: [number, number] = [1, 8];

export const DEFAULT_LINES: Readonly<Record<'state' | 'county', Readonly<LineSettings>>> = {
  state: { visible: false, color: '#0d0d0d', width: 3 },
  county: { visible: false, color: '#e6e6e6', width: 1 },
};

export function defaultSurfaceSettings(): SurfaceSettings {
  return { visible: true, opacity: 1 };
}

export function defaultRemoteSettings(settings: Record<string, RemoteSettingValue>): RemoteSettings {
  return {
    visible: false,
    outline: false,
    pointSize: DEFAULT_POINT_SIZE,
    opacity: 1,
    colormap: DEFAULT_COLORMAP,
    settings: { ...settings },
  };
}

export function emptyDocument(): ViewerDocument {
  return {
    v: 1,
    scene: { verticalExaggeration: DEFAULT_VE, colorMode: 'unit', colormap: DEFAULT_COLORMAP, surfacesShareScale: false },
    surfaces: {},
    boundaries: { state: { ...DEFAULT_LINES.state }, county: { ...DEFAULT_LINES.county }, drapeTarget: null },
    remote: {},
    camera: null,
  };
}

export interface DocumentTarget {
  surfaceIds: readonly string[];
  /** Remote source ids with their default settings. */
  remote: readonly { id: string; defaultSettings: object }[];
}

/**
 * The document for a loaded dataset: defaults for every surface and remote source, with the
 * values from `base` (such as a saved view) where its ids match. Returns the ids of `base` that
 * this dataset does not have, so a caller can say what was left out.
 */
export function documentFor(target: DocumentTarget, base?: ViewerDocument): { doc: ViewerDocument; ignored: string[] } {
  const doc = base ? structuredClone(base) : emptyDocument();
  const ignored: string[] = [];
  const surfaces: Record<string, SurfaceSettings> = {};
  for (const id of target.surfaceIds) surfaces[id] = doc.surfaces[id] ?? defaultSurfaceSettings();
  ignored.push(...Object.keys(doc.surfaces).filter((id) => !(id in surfaces)));
  const remote: Record<string, RemoteSettings> = {};
  for (const { id, defaultSettings } of target.remote) {
    const defaults = defaultRemoteSettings(defaultSettings as Record<string, RemoteSettingValue>);
    const saved = doc.remote[id];
    remote[id] = saved ? { ...saved, settings: { ...defaults.settings, ...saved.settings } } : defaults;
  }
  ignored.push(...Object.keys(doc.remote).filter((id) => !(id in remote)));
  const drape = doc.boundaries.drapeTarget;
  if (drape !== null && drape !== FLAT_TARGET_ID && !(drape in surfaces)) {
    ignored.push(drape);
    doc.boundaries.drapeTarget = null;
  }
  return { doc: { ...doc, surfaces, remote }, ignored: [...new Set(ignored)] };
}

export class DocumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DocumentError';
  }
}

const HEX = /^#[0-9a-fA-F]{6}$/;

function check(ok: boolean, path: string, what: string): void {
  if (!ok) throw new DocumentError(`${path}: ${what}`);
}

function exactKeys(x: Record<string, unknown>, keys: readonly string[], path: string): void {
  for (const k of Object.keys(x)) check(keys.includes(k), path, `unknown key "${k}"`);
  for (const k of keys) check(k in x, path, `missing "${k}"`);
}

function inRange(x: unknown, [lo, hi]: [number, number]): boolean {
  return isNum(x) && x >= lo && x <= hi;
}

function checkLines(x: unknown, path: string): void {
  check(isObject(x), path, 'not an object');
  const o = x as Record<string, unknown>;
  exactKeys(o, ['visible', 'color', 'width'], path);
  check(typeof o.visible === 'boolean', `${path}.visible`, 'not a boolean');
  check(typeof o.color === 'string' && HEX.test(o.color), `${path}.color`, 'not a #rrggbb color');
  check(inRange(o.width, LINE_WIDTH_RANGE), `${path}.width`, `not a number in ${LINE_WIDTH_RANGE.join('–')}`);
}

const isColormap = (x: unknown): boolean => (COLORMAPS as readonly unknown[]).includes(x);

/** Throws a {@link DocumentError} naming the first problem; matches the JSON Schema. */
export function validateDocument(x: unknown): ViewerDocument {
  check(isObject(x), 'document', 'not an object');
  const d = x as Record<string, unknown>;
  exactKeys(d, ['v', 'scene', 'surfaces', 'boundaries', 'remote', 'camera'], 'document');
  check(d.v === 1, 'v', 'unsupported version');

  check(isObject(d.scene), 'scene', 'not an object');
  const scene = d.scene as Record<string, unknown>;
  exactKeys(scene, ['verticalExaggeration', 'colorMode', 'colormap', 'surfacesShareScale'], 'scene');
  check(inRange(scene.verticalExaggeration, VE_RANGE), 'scene.verticalExaggeration', `not a number in ${VE_RANGE.join('–')}`);
  check(scene.colorMode === 'unit' || scene.colorMode === 'elevation', 'scene.colorMode', 'not "unit" or "elevation"');
  check(isColormap(scene.colormap), 'scene.colormap', 'not a known colormap');
  check(typeof scene.surfacesShareScale === 'boolean', 'scene.surfacesShareScale', 'not a boolean');

  check(isObject(d.surfaces), 'surfaces', 'not an object');
  for (const [id, s] of Object.entries(d.surfaces as Record<string, unknown>)) {
    const path = `surfaces.${id}`;
    check(isObject(s), path, 'not an object');
    const o = s as Record<string, unknown>;
    exactKeys(o, ['visible', 'opacity'], path);
    check(typeof o.visible === 'boolean', `${path}.visible`, 'not a boolean');
    check(inRange(o.opacity, [0, 1]), `${path}.opacity`, 'not a number in 0–1');
  }

  check(isObject(d.boundaries), 'boundaries', 'not an object');
  const b = d.boundaries as Record<string, unknown>;
  exactKeys(b, ['state', 'county', 'drapeTarget'], 'boundaries');
  checkLines(b.state, 'boundaries.state');
  checkLines(b.county, 'boundaries.county');
  check(b.drapeTarget === null || typeof b.drapeTarget === 'string', 'boundaries.drapeTarget', 'not a string or null');

  check(isObject(d.remote), 'remote', 'not an object');
  for (const [id, r] of Object.entries(d.remote as Record<string, unknown>)) {
    const path = `remote.${id}`;
    check(isObject(r), path, 'not an object');
    const o = r as Record<string, unknown>;
    exactKeys(o, ['visible', 'outline', 'pointSize', 'opacity', 'colormap', 'settings'], path);
    check(typeof o.visible === 'boolean', `${path}.visible`, 'not a boolean');
    check(typeof o.outline === 'boolean', `${path}.outline`, 'not a boolean');
    check(inRange(o.pointSize, POINT_SIZE_RANGE), `${path}.pointSize`, `not a number in ${POINT_SIZE_RANGE.join('–')}`);
    check(inRange(o.opacity, [0, 1]), `${path}.opacity`, 'not a number in 0–1');
    check(isColormap(o.colormap), `${path}.colormap`, 'not a known colormap');
    check(isObject(o.settings), `${path}.settings`, 'not an object');
    for (const [k, v] of Object.entries(o.settings as Record<string, unknown>)) {
      check(isNum(v) || typeof v === 'boolean', `${path}.settings.${k}`, 'not a number or boolean');
    }
  }

  check(d.camera === null || isCameraState(d.camera), 'camera', 'not a camera or null');
  if (d.camera !== null) exactKeys(d.camera as Record<string, unknown>, CAMERA_KEYS, 'camera');
  return x as unknown as ViewerDocument;
}

const CAMERA_KEYS = ['position', 'focalPoint', 'viewUp', 'viewAngle', 'parallel', 'parallelScale'];
