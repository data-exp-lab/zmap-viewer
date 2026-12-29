import { type ColormapName, COLORMAPS, DEFAULT_COLORMAP, FLAT_TARGET_ID, type LayerKind, MAX_MESH_CONDITIONS, type MeshCondition } from '@data-exp-lab/layers';
import { isNum, isObject } from '@data-exp-lab/core';
import { isCameraState, type CameraState } from '@data-exp-lab/navigation';
import type { Footprint } from '@data-exp-lab/geo';

/**
 * Everything a person sets in the viewer, as plain JSON: what is shown and how, and the camera.
 * It holds no data and nothing derived from data (loaded points, legends, fetch progress): each
 * viewer derives those itself. `schemas/viewer-document.schema.json` describes the same shape.
 *
 * Every layer, wherever its data comes from (the dataset, a remote source, the bundled boundary
 * lines, or one put in by Python or a file), has one entry in `layers`, shaped by its kind. Where
 * the data comes from is not part of the document. Version 1 documents are upgraded on reading
 * ({@link upgradeDocument}).
 */
export interface ViewerDocument {
  v: 2;
  scene: SceneSettings;
  /** By layer id. */
  layers: Record<string, LayerSettings>;
  /** Fetch settings of the remote sources, by source id (which is also its layer's id). */
  remote: Record<string, RemoteSettings>;
  /** In the domain frame (see `camera.ts`); null until the scene has a view. */
  camera: CameraState | null;
  /**
   * Layers picked in the layer list, in the order picked: the panel edits them, and Python and
   * analysis tools can ask for them. Saved views and links leave it empty.
   */
  selectedLayers: string[];
  /** How the log view lays out the holes it shows. */
  logs: LogSettings;
  /** Groups a person made in the layer list, in their order; a layer is in at most one. */
  groups: LayerGroup[];
  /**
   * Layers kept from a remote fetch, by layer id: what to fetch again (the source, the view's
   * footprint and the settings), never the data. Each has its own entry in `layers`.
   */
  fetched: Record<string, FetchedLayer>;
  /** Named SQL queries and Python scripts, by id: listed in the tree, edited in their panels. */
  scripts: Record<string, Script>;
  /** Steps that make an item from others, by the id of the item they make (#81). */
  modifiers: Record<string, Modifier>;
  /**
   * Each item's modifier stack, by the item's id (a points layer, or else a table): steps applied in
   * order to its data, the last step's result shown in its place.
   */
  stacks: Record<string, StackStep[]>;
  /** Charts, by id: a chart type (as plugins contribute them) and its parameters, shown in the Charts panel. */
  charts: Record<string, ChartDef>;
  /** A path measured in the scene: its points in order; none when nothing is measured. */
  measurement: Measurement;
}

export interface Measurement {
  /** Scene x and y, elevation in feet. */
  points: [number, number, number][];
  /** What each point was put on: a layer's id, or null for something else drawn. */
  on: (string | null)[];
}

export const MAX_MEASURE_POINTS = 100;

export interface ChartDef {
  label: string;
  type: string;
  params: Record<string, StepParam>;
}

export const MAX_CHARTS = 100;

/** A parameter's value: what the step type's parameter of that name says it is. */
export type StepParam = string | number | boolean | string[];

/** One step of a modifier stack: a step type (as plugins contribute them) and its parameters. */
export interface StackStep {
  /** Unique within its stack. */
  id: string;
  type: string;
  enabled: boolean;
  params: Record<string, StepParam>;
}

export const MAX_STACKS = 200;
export const MAX_STACK_STEPS = 32;

/** What a modifier's result is made into. */
export type ModifierOutputKind = 'table' | 'points' | 'holes';

/**
 * A DuckDB query (or a Python script) over named inputs, made into an item. The query (inline, or a
 * saved script of its language, so one script can serve several modifiers) reads each input by its
 * name; `inputs` says which table each name is. A Python script gets each input as a `Table`
 * variable of that name and sets `result`. Its output's layers have ids `<id>` (a table or points) or `<id>:<hole>` (holes).
 */
export interface Modifier {
  label: string;
  op: ModifierOp;
  /** Name in the query → table name (as listed in the SQL panel). */
  inputs: Record<string, string>;
  /** Used when `script` is null. */
  query: string;
  /** A script in `scripts`, used in place of `query`. */
  script: string | null;
  as: {
    kind: ModifierOutputKind;
    /** For holes: a hole schema id, for its column names; null to detect them. */
    schema: string | null;
    /** For holes and points with x and y: their coordinate system; null for the schema's, or the scene's. */
    crs: string | null;
  };
  enabled: boolean;
}

export type ModifierOp = 'sql' | 'python';

export const MAX_MODIFIERS = 100;
/** Names a query reads its inputs by: SQL identifiers that need no quoting. */
export const INPUT_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

export type ScriptLanguage = 'sql' | 'python';

export interface Script {
  label: string;
  language: ScriptLanguage;
  text: string;
}

/** Most scripts a document holds, and the longest a script may be (characters). */
export const MAX_SCRIPTS = 200;
export const MAX_SCRIPT_CHARS = 64_000;

export interface FetchedLayer {
  /** The remote source's id. */
  source: string;
  label: string;
  /** The view it was fetched for, in the scene's CRS. */
  footprint: Footprint;
  settings: Record<string, RemoteSettingValue>;
}

/** Most kept fetches a document holds. */
export const MAX_FETCHED = 100;

/** Layers a person put together: shown, hidden and picked as one. */
export interface LayerGroup {
  id: string;
  label: string;
  layers: string[];
}

/** Most groups a document holds. */
export const MAX_GROUPS = 1000;

/** Most layers one selection holds: hundreds of drilled holes, with room to grow. */
export const MAX_SELECTED = 100_000;

/** Where the log view puts depth 0 of each hole. */
export type LogDatum = 'depth' | 'elevation' | 'flatten';

export interface LogSettings {
  /**
   * What the holes are put in order by: `name`, `elevation`, `depth`, `lon`, `lat`, `meta:<column>`
   * or `top:<property>=<category>` (the depth of that category's top). Null for the order given.
   */
  sortBy: string | null;
  descending: boolean;
  /** Depth below each collar, elevation, or depth below the top of `flattenOn`. */
  datum: LogDatum;
  /** For `flatten`: a category of a property, `<property>=<category>`. */
  flattenOn: string | null;
  /** The property that fills each log (intervals), and the one drawn as a curve (numbers); null for the first of each. */
  fill: string | null;
  curve: string | null;
  /** For `elevation`: each collar's elevation from the hole's tables, or the DEM's ground there. */
  collar: CollarSource;
}

export type ColorMode = 'unit' | 'elevation';

export interface SceneSettings {
  verticalExaggeration: number;
  colorMode: ColorMode;
  colormap: ColormapName;
  /** Shown surfaces join the shared color scale of the shown point layers. */
  surfacesShareScale: boolean;
  scaleBar: ScaleBarSettings;
}

/** A striped post with labelled elevations and two arms measuring distance along the ground. */
export interface ScaleBarSettings {
  visible: boolean;
  /** Where the post stands, scene x and y; null for the south-west corner of the data. */
  at: [number, number] | null;
}

export const DEFAULT_SCALE_BAR: ScaleBarSettings = { visible: false, at: null };


export interface SurfaceSettings {
  kind: 'surface';
  visible: boolean;
  opacity: number;
}

export interface PointsSettings {
  kind: 'points';
  visible: boolean;
  pointSize: number;
  opacity: number;
  colormap: ColormapName;
  /** The channel the points are colored by (a column of their table); null for their elevation. */
  colorBy: string | null;
  /** For a numeric channel: the values the colormap spans; null for the channel's own range. */
  range: [number, number] | null;
}

export interface LinesSettings {
  kind: 'lines';
  visible: boolean;
  /** `#rrggbb` */
  color: string;
  /** Pixels. */
  width: number;
  /** A surface layer's id, or the flat plane's id; null for the default (the flat plane). */
  drapeTarget: string | null;
  /** Not draped, the height of the flat plane, feet (negative below datum); null for the top of the data. */
  elevation: number | null;
}

/** A geo-registered image draped on a surface. */
export interface ImageSettings {
  kind: 'image';
  visible: boolean;
  opacity: number;
  /** As for lines: a surface layer's id, the flat plane's id, or null for the flat plane. */
  drapeTarget: string | null;
  /** As for lines: the flat plane's height, feet, or null for the top of the data. */
  elevation: number | null;
  /** For a one-band image (or a value and an alpha): the colormap its values are drawn with. */
  colormap: ColormapName;
  /** The values the colormap spans, low to high; null for the image's own range. */
  range: [number, number] | null;
  /**
   * For a one-band image: drawn at its own values as heights, `value × scale + offset` feet, in place
   * of draping. Null to drape.
   */
  height: ImageHeight | null;
}

export interface ImageHeight {
  /** Feet per unit of the image's values: 1 for feet, 3.28084 for metres. */
  scale: number;
  /** Feet added after scaling. */
  offset: number;
}

/** Where a hole's collar is: its elevation from the hole's tables, or from the DEM at the collar. */
export type CollarSource = 'file' | 'dem';

/** A drilled hole, drawn down from its collar and coloured by one of its properties. */
export interface HoleSettings {
  kind: 'hole';
  visible: boolean;
  /** The property shown; null for the hole set's first. */
  property: string | null;
  /** For a numeric property: the colormap, and the values it spans (null for the property's own range). */
  colormap: ColormapName;
  range: [number, number] | null;
  /** Pixels. */
  width: number;
  collar: CollarSource;
  /**
   * The coordinate system of the hole's x and y (an EPSG code, proj4 or WKT), to place it again
   * after it was read in: holes of one set can be in different UTM zones. Null for the set's own.
   */
  crs: string | null;
}

export type MeshColorMode = 'color' | 'elevation' | 'property';
export const MESH_COLOR_MODES: readonly MeshColorMode[] = ['color', 'elevation', 'property'];

/** Triangle surfaces and bodies, colored alike, by elevation, or by a column of their table. */
export interface MeshSettings {
  kind: 'mesh';
  visible: boolean;
  opacity: number;
  /** `#rrggbb`: every feature's color in the `color` mode. */
  color: string;
  colorMode: MeshColorMode;
  /** In the `property` mode: the column of the layer's table each feature is colored by. */
  property: string | null;
  colormap: ColormapName;
  /** The values the colormap spans (elevations in feet, or the property's); null for the layer's own range. */
  range: [number, number] | null;
  /** Only the features that meet every condition are shown; null for all. */
  filter: MeshCondition[] | null;
}

export type LayerSettings = SurfaceSettings | PointsSettings | LinesSettings | ImageSettings | HoleSettings | MeshSettings;
export type SettingsOf<K extends LayerKind> = Extract<LayerSettings, { kind: K }>;

export type RemoteSettingValue = number | boolean;

export interface RemoteSettings {
  /** Draw the area the source would fetch for the current view. */
  outline: boolean;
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
export const HOLE_WIDTH_RANGE: [number, number] = [1, 12];
export const LOG_DATUMS: readonly LogDatum[] = ['depth', 'elevation', 'flatten'];
export const DEFAULT_LOGS: Readonly<LogSettings> = { sortBy: null, descending: false, datum: 'depth', flattenOn: null, fill: null, curve: null, collar: 'file' };

/** Layer ids of the bundled state and county lines. */
export const STATE_LINES = 'census-state';
export const COUNTY_LINES = 'census-county';

export const DEFAULT_LINES: Readonly<Record<typeof STATE_LINES | typeof COUNTY_LINES, Readonly<LinesSettings>>> = {
  [STATE_LINES]: { kind: 'lines', visible: false, color: '#0d0d0d', width: 3, drapeTarget: null, elevation: null },
  [COUNTY_LINES]: { kind: 'lines', visible: false, color: '#e6e6e6', width: 1, drapeTarget: null, elevation: null },
};

/** Settings for a new layer of `kind`; `overrides` come from the layer's source (a line color, say). */
export function defaultLayerSettings<K extends LayerKind>(kind: K, overrides: Partial<SettingsOf<K>> = {}): SettingsOf<K> {
  const base: Record<LayerKind, LayerSettings> = {
    surface: { kind: 'surface', visible: true, opacity: 1 },
    points: { kind: 'points', visible: false, pointSize: DEFAULT_POINT_SIZE, opacity: 1, colormap: DEFAULT_COLORMAP, colorBy: null, range: null },
    lines: { kind: 'lines', visible: true, color: '#ffffff', width: 2, drapeTarget: null, elevation: null },
    image: { kind: 'image', visible: true, opacity: 1, drapeTarget: null, elevation: null, colormap: 'Grayscale', range: null, height: null },
    hole: { kind: 'hole', visible: true, property: null, colormap: DEFAULT_COLORMAP, range: null, width: 4, collar: 'file', crs: null },
    mesh: { kind: 'mesh', visible: false, opacity: 1, color: '#b8a98c', colorMode: 'color', property: null, colormap: DEFAULT_COLORMAP, range: null, filter: null },
  };
  return { ...base[kind], ...overrides, kind } as SettingsOf<K>;
}

export function defaultRemoteSettings(settings: Record<string, RemoteSettingValue>): RemoteSettings {
  return { outline: false, settings: { ...settings } };
}

export function emptyDocument(): ViewerDocument {
  return {
    v: 2,
    scene: { verticalExaggeration: DEFAULT_VE, colorMode: 'unit', colormap: DEFAULT_COLORMAP, surfacesShareScale: false, scaleBar: { ...DEFAULT_SCALE_BAR } },
    layers: {},
    remote: {},
    camera: null,
    selectedLayers: [],
    logs: { ...DEFAULT_LOGS },
    groups: [],
    fetched: {},
    scripts: {},
    modifiers: {},
    stacks: {},
    charts: {},
    measurement: { points: [], on: [] },
  };
}

/** A layer the viewer has, with the settings a new one starts with. */
export interface LayerTarget {
  id: string;
  kind: LayerKind;
  defaults?: Partial<LayerSettings>;
}

export interface DocumentTarget {
  layers: readonly LayerTarget[];
  /** Remote source ids with their default settings. */
  remote: readonly { id: string; defaultSettings: object }[];
}

/**
 * The document for the layers a viewer has: defaults for each, with the values from `base` (such
 * as a saved view) where the id and kind match. Returns the ids of `base` that this viewer does
 * not have (or has as another kind), so a caller can say what was left out.
 */
export function documentFor(target: DocumentTarget, base?: ViewerDocument): { doc: ViewerDocument; ignored: string[] } {
  const doc = base ? structuredClone(base) : emptyDocument();
  const layers: Record<string, LayerSettings> = {};
  for (const { id, kind, defaults } of target.layers) {
    const saved = doc.layers[id];
    layers[id] = saved?.kind === kind ? saved : defaultLayerSettings(kind, defaults as Partial<SettingsOf<typeof kind>>);
  }
  const ignored = Object.keys(doc.layers).filter((id) => layers[id] !== doc.layers[id] || !(id in layers));
  const remote: Record<string, RemoteSettings> = {};
  for (const { id, defaultSettings } of target.remote) {
    const defaults = defaultRemoteSettings(defaultSettings as Record<string, RemoteSettingValue>);
    const saved = doc.remote[id];
    remote[id] = saved ? { ...saved, settings: { ...defaults.settings, ...saved.settings } } : defaults;
  }
  ignored.push(...Object.keys(doc.remote).filter((id) => !(id in remote)));
  for (const [id, l] of Object.entries(layers)) {
    if ((l.kind !== 'lines' && l.kind !== 'image') || l.drapeTarget === null || l.drapeTarget === FLAT_TARGET_ID) continue;
    if (layers[l.drapeTarget]?.kind === 'surface') continue;
    ignored.push(l.drapeTarget);
    layers[id] = { ...l, drapeTarget: null };
  }
  // A kept fetch whose source this viewer has stays, with its layer's settings; it is fetched again.
  const fetched: Record<string, FetchedLayer> = {};
  for (const [id, f] of Object.entries(doc.fetched)) {
    const saved = doc.layers[id];
    if (!(f.source in remote) || !saved) continue;
    fetched[id] = f;
    layers[id] = saved;
  }
  // A modifier's output is made again from its inputs; its layers keep their settings meanwhile.
  const outputs: string[] = [];
  for (const [id, saved] of Object.entries(doc.layers)) {
    const owner = id.includes(':') ? id.slice(0, id.indexOf(':')) : id;
    if (!(owner in doc.modifiers) || id in layers) continue;
    layers[id] = saved;
    outputs.push(id);
  }
  const kept = new Set([...Object.keys(fetched), ...outputs]);
  const lost = ignored.filter((id) => !kept.has(id));
  // Members this viewer does not have leave their groups; a group left empty goes.
  const groups = doc.groups.map((g) => ({ ...g, layers: g.layers.filter((id) => id in layers) })).filter((g) => g.layers.length > 0);
  // A selection is not reported as ignored: saved views do not carry one.
  const selected = doc.selectedLayers.filter((id) => id in layers);
  return { doc: { ...doc, layers, remote, selectedLayers: selected, groups, fetched }, ignored: [...new Set(lost)] };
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

const isColormap = (x: unknown): boolean => (COLORMAPS as readonly unknown[]).includes(x);
const isBool = (x: unknown): boolean => typeof x === 'boolean';

/** Most values one condition lists, as many as a category column has. */
const MAX_FILTER_VALUES = 100_000;

function checkMeshFilter(x: unknown, path: string): void {
  if (x === null) return;
  check(Array.isArray(x) && x.length <= MAX_MESH_CONDITIONS, path, `not null or a list of at most ${MAX_MESH_CONDITIONS} conditions`);
  (x as unknown[]).forEach((c, i) => {
    const at = `${path}.${i}`;
    check(isObject(c), at, 'not an object');
    const o = c as Record<string, unknown>;
    exactKeys(o, ['property', 'values' in o ? 'values' : 'range'], at);
    check(typeof o.property === 'string' && o.property.length <= 500, `${at}.property`, 'not a string');
    if ('values' in o) {
      const ok = Array.isArray(o.values) && o.values.length <= MAX_FILTER_VALUES && o.values.every((v) => typeof v === 'string' && v.length <= 500);
      check(ok, `${at}.values`, 'not a list of strings');
    } else {
      const ok = Array.isArray(o.range) && o.range.length === 2 && o.range.every((v) => v === null || isNum(v));
      check(ok, `${at}.range`, 'not [low, high] with numbers or null');
    }
  });
}

function checkLayer(x: unknown, path: string): void {
  check(isObject(x), path, 'not an object');
  const o = x as Record<string, unknown>;
  check(isBool(o.visible), `${path}.visible`, 'not a boolean');
  switch (o.kind) {
    case 'surface':
      exactKeys(o, ['kind', 'visible', 'opacity'], path);
      check(inRange(o.opacity, [0, 1]), `${path}.opacity`, 'not a number in 0–1');
      return;
    case 'points':
      exactKeys(o, ['kind', 'visible', 'pointSize', 'opacity', 'colormap', 'colorBy', 'range'], path);
      check(inRange(o.pointSize, POINT_SIZE_RANGE), `${path}.pointSize`, `not a number in ${POINT_SIZE_RANGE.join('–')}`);
      check(inRange(o.opacity, [0, 1]), `${path}.opacity`, 'not a number in 0–1');
      check(isColormap(o.colormap), `${path}.colormap`, 'not a known colormap');
      check(o.colorBy === null || (typeof o.colorBy === 'string' && o.colorBy.length <= 500), `${path}.colorBy`, 'not a string or null');
      check(isRange(o.range), `${path}.range`, 'not null or [low, high] with low < high');
      return;
    case 'lines':
      exactKeys(o, ['kind', 'visible', 'color', 'width', 'drapeTarget', 'elevation'], path);
      check(typeof o.color === 'string' && HEX.test(o.color), `${path}.color`, 'not a #rrggbb color');
      check(inRange(o.width, LINE_WIDTH_RANGE), `${path}.width`, `not a number in ${LINE_WIDTH_RANGE.join('–')}`);
      check(o.drapeTarget === null || typeof o.drapeTarget === 'string', `${path}.drapeTarget`, 'not a string or null');
      check(o.elevation === null || (typeof o.elevation === 'number' && Number.isFinite(o.elevation)), `${path}.elevation`, 'not a number or null');
      return;
    case 'image':
      exactKeys(o, ['kind', 'visible', 'opacity', 'drapeTarget', 'elevation', 'colormap', 'range', 'height'], path);
      if (o.height !== null) {
        check(isObject(o.height), `${path}.height`, 'not an object or null');
        const h = o.height as Record<string, unknown>;
        exactKeys(h, ['scale', 'offset'], `${path}.height`);
        check(typeof h.scale === 'number' && Number.isFinite(h.scale) && h.scale !== 0, `${path}.height.scale`, 'not a finite number other than 0');
        check(typeof h.offset === 'number' && Number.isFinite(h.offset), `${path}.height.offset`, 'not a finite number');
      }
      check(inRange(o.opacity, [0, 1]), `${path}.opacity`, 'not a number in 0–1');
      check(isColormap(o.colormap), `${path}.colormap`, 'not a known colormap');
      check(isRange(o.range), `${path}.range`, 'not null or [low, high] with low < high');
      check(o.drapeTarget === null || typeof o.drapeTarget === 'string', `${path}.drapeTarget`, 'not a string or null');
      check(o.elevation === null || (typeof o.elevation === 'number' && Number.isFinite(o.elevation)), `${path}.elevation`, 'not a number or null');
      return;
    case 'hole':
      exactKeys(o, ['kind', 'visible', 'property', 'colormap', 'range', 'width', 'collar', 'crs'], path);
      check(o.crs === null || (typeof o.crs === 'string' && o.crs.trim().length > 0 && o.crs.length <= 20_000), `${path}.crs`, 'not a coordinate system or null');
      check(o.property === null || (typeof o.property === 'string' && o.property.length <= 500), `${path}.property`, 'not a string or null');
      check(isColormap(o.colormap), `${path}.colormap`, 'not a known colormap');
      check(isRange(o.range), `${path}.range`, 'not null or [low, high] with low < high');
      check(inRange(o.width, HOLE_WIDTH_RANGE), `${path}.width`, `not a number in ${HOLE_WIDTH_RANGE.join('–')}`);
      check(o.collar === 'file' || o.collar === 'dem', `${path}.collar`, 'not "file" or "dem"');
      return;
    case 'mesh':
      exactKeys(o, ['kind', 'visible', 'opacity', 'color', 'colorMode', 'property', 'colormap', 'range', 'filter'], path);
      checkMeshFilter(o.filter, `${path}.filter`);
      check(inRange(o.opacity, [0, 1]), `${path}.opacity`, 'not a number in 0–1');
      check(typeof o.color === 'string' && HEX.test(o.color), `${path}.color`, 'not a #rrggbb color');
      check((MESH_COLOR_MODES as readonly unknown[]).includes(o.colorMode), `${path}.colorMode`, 'not "color", "elevation" or "property"');
      check(o.property === null || (typeof o.property === 'string' && o.property.length <= 500), `${path}.property`, 'not a string or null');
      check(isColormap(o.colormap), `${path}.colormap`, 'not a known colormap');
      check(isRange(o.range), `${path}.range`, 'not null or [low, high] with low < high');
      return;
    default:
      check(false, `${path}.kind`, 'not "surface", "points", "lines", "image", "hole" or "mesh"');
  }
}

/** Throws a {@link DocumentError} naming the first problem; matches the JSON Schema. */
export function validateDocument(x: unknown): ViewerDocument {
  check(isObject(x), 'document', 'not an object');
  const d = x as Record<string, unknown>;
  exactKeys(d, ['v', 'scene', 'layers', 'remote', 'camera', 'selectedLayers', 'logs', 'groups', 'fetched', 'scripts', 'modifiers', 'stacks', 'charts', 'measurement'], 'document');
  check(d.v === 2, 'v', 'unsupported version');

  check(isObject(d.scene), 'scene', 'not an object');
  const scene = d.scene as Record<string, unknown>;
  exactKeys(scene, ['verticalExaggeration', 'colorMode', 'colormap', 'surfacesShareScale', 'scaleBar'], 'scene');
  check(inRange(scene.verticalExaggeration, VE_RANGE), 'scene.verticalExaggeration', `not a number in ${VE_RANGE.join('–')}`);
  check(scene.colorMode === 'unit' || scene.colorMode === 'elevation', 'scene.colorMode', 'not "unit" or "elevation"');
  check(isColormap(scene.colormap), 'scene.colormap', 'not a known colormap');
  check(isBool(scene.surfacesShareScale), 'scene.surfacesShareScale', 'not a boolean');
  check(isObject(scene.scaleBar), 'scene.scaleBar', 'not an object');
  const bar = scene.scaleBar as Record<string, unknown>;
  exactKeys(bar, ['visible', 'at'], 'scene.scaleBar');
  check(isBool(bar.visible), 'scene.scaleBar.visible', 'not a boolean');
  check(bar.at === null || (Array.isArray(bar.at) && bar.at.length === 2 && bar.at.every(isNum)), 'scene.scaleBar.at', 'not null or [x, y]');

  check(isObject(d.layers), 'layers', 'not an object');
  for (const [id, l] of Object.entries(d.layers as Record<string, unknown>)) checkLayer(l, `layers.${id}`);

  check(isObject(d.remote), 'remote', 'not an object');
  for (const [id, r] of Object.entries(d.remote as Record<string, unknown>)) {
    const path = `remote.${id}`;
    check(isObject(r), path, 'not an object');
    const o = r as Record<string, unknown>;
    exactKeys(o, ['outline', 'settings'], path);
    check(isBool(o.outline), `${path}.outline`, 'not a boolean');
    check(isObject(o.settings), `${path}.settings`, 'not an object');
    for (const [k, v] of Object.entries(o.settings as Record<string, unknown>)) {
      check(isNum(v) || isBool(v), `${path}.settings.${k}`, 'not a number or boolean');
    }
  }

  check(d.camera === null || isCameraState(d.camera), 'camera', 'not a camera or null');

  const sel = d.selectedLayers;
  check(Array.isArray(sel) && sel.length <= MAX_SELECTED, 'selectedLayers', `not a list of at most ${MAX_SELECTED} ids`);
  const seen = new Set<string>();
  for (const id of sel as unknown[]) {
    check(typeof id === 'string' && id in (d.layers as Record<string, unknown>), 'selectedLayers', `${JSON.stringify(id)} is not a layer`);
    check(!seen.has(id as string), 'selectedLayers', `${id} is listed twice`);
    seen.add(id as string);
  }
  if (d.camera !== null) exactKeys(d.camera as Record<string, unknown>, CAMERA_KEYS, 'camera');

  check(isObject(d.logs), 'logs', 'not an object');
  const logs = d.logs as Record<string, unknown>;
  exactKeys(logs, ['sortBy', 'descending', 'datum', 'flattenOn', 'fill', 'curve', 'collar'], 'logs');
  for (const k of ['fill', 'curve'] as const) {
    check(logs[k] === null || (typeof logs[k] === 'string' && logs[k].length <= 500), `logs.${k}`, 'not a string or null');
  }
  check(logs.sortBy === null || (typeof logs.sortBy === 'string' && logs.sortBy.length <= 500), 'logs.sortBy', 'not a string or null');
  check(isBool(logs.descending), 'logs.descending', 'not a boolean');
  check(LOG_DATUMS.includes(logs.datum as LogDatum), 'logs.datum', 'not "depth", "elevation" or "flatten"');
  check(logs.flattenOn === null || (typeof logs.flattenOn === 'string' && logs.flattenOn.length <= 500), 'logs.flattenOn', 'not a string or null');
  check(logs.collar === 'file' || logs.collar === 'dem', 'logs.collar', 'not "file" or "dem"');

  check(Array.isArray(d.groups) && d.groups.length <= MAX_GROUPS, 'groups', `not a list of at most ${MAX_GROUPS} groups`);
  const groupIds = new Set<string>();
  const grouped = new Set<string>();
  for (const [k, g] of (d.groups as unknown[]).entries()) {
    const path = `groups.${k}`;
    check(isObject(g), path, 'not an object');
    const o = g as Record<string, unknown>;
    exactKeys(o, ['id', 'label', 'layers'], path);
    check(typeof o.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(o.id) && !groupIds.has(o.id), `${path}.id`, 'not a unique id of letters, digits, _ and -');
    groupIds.add(o.id as string);
    check(typeof o.label === 'string' && o.label.length >= 1 && o.label.length <= 200, `${path}.label`, 'not a name of 1 to 200 characters');
    check(Array.isArray(o.layers) && o.layers.length >= 1 && o.layers.length <= MAX_SELECTED, `${path}.layers`, 'not a list of layer ids');
    for (const id of o.layers as unknown[]) {
      check(typeof id === 'string' && id in (d.layers as Record<string, unknown>), `${path}.layers`, `${JSON.stringify(id)} is not a layer`);
      check(!grouped.has(id as string), `${path}.layers`, `${id} is already in a group`);
      grouped.add(id as string);
    }
  }
  check(isObject(d.fetched) && Object.keys(d.fetched).length <= MAX_FETCHED, 'fetched', `not an object of at most ${MAX_FETCHED} kept fetches`);
  for (const [id, f] of Object.entries(d.fetched as Record<string, unknown>)) {
    const path = `fetched.${id}`;
    check(isObject(f), path, 'not an object');
    const o = f as Record<string, unknown>;
    exactKeys(o, ['source', 'label', 'footprint', 'settings'], path);
    check(id in (d.layers as Record<string, unknown>), path, 'has no entry in layers');
    check(typeof o.source === 'string' && o.source.length > 0 && o.source.length <= 200, `${path}.source`, 'not a source id');
    check(typeof o.label === 'string' && o.label.length > 0 && o.label.length <= 200, `${path}.label`, 'not a name of 1 to 200 characters');
    check(isFootprint(o.footprint), `${path}.footprint`, 'not a view footprint');
    check(isObject(o.settings), `${path}.settings`, 'not an object');
    for (const [k, v] of Object.entries(o.settings as Record<string, unknown>)) check(isNum(v) || isBool(v), `${path}.settings.${k}`, 'not a number or boolean');
  }
  check(isObject(d.scripts) && Object.keys(d.scripts).length <= MAX_SCRIPTS, 'scripts', `not an object of at most ${MAX_SCRIPTS} scripts`);
  for (const [id, sc] of Object.entries(d.scripts as Record<string, unknown>)) {
    const path = `scripts.${id}`;
    check(/^[A-Za-z0-9_-]{1,64}$/.test(id), path, 'not an id of letters, digits, _ and -');
    check(isObject(sc), path, 'not an object');
    const o = sc as Record<string, unknown>;
    exactKeys(o, ['label', 'language', 'text'], path);
    check(typeof o.label === 'string' && o.label.length >= 1 && o.label.length <= 200, `${path}.label`, 'not a name of 1 to 200 characters');
    check(o.language === 'sql' || o.language === 'python', `${path}.language`, 'not "sql" or "python"');
    check(typeof o.text === 'string' && o.text.length <= MAX_SCRIPT_CHARS, `${path}.text`, `not text of at most ${MAX_SCRIPT_CHARS} characters`);
  }
  check(isObject(d.modifiers) && Object.keys(d.modifiers).length <= MAX_MODIFIERS, 'modifiers', `not an object of at most ${MAX_MODIFIERS} modifiers`);
  for (const [id, m] of Object.entries(d.modifiers as Record<string, unknown>)) {
    const path = `modifiers.${id}`;
    check(/^[A-Za-z0-9_-]{1,64}$/.test(id), path, 'not an id of letters, digits, _ and -');
    check(isObject(m), path, 'not an object');
    const o = m as Record<string, unknown>;
    exactKeys(o, ['label', 'op', 'inputs', 'query', 'script', 'as', 'enabled'], path);
    check(typeof o.label === 'string' && o.label.length >= 1 && o.label.length <= 200, `${path}.label`, 'not a name of 1 to 200 characters');
    check(o.op === 'sql' || o.op === 'python', `${path}.op`, 'not "sql" or "python"');
    check(isObject(o.inputs) && Object.keys(o.inputs).length <= 20, `${path}.inputs`, 'not an object of at most 20 inputs');
    for (const [name, table] of Object.entries(o.inputs as Record<string, unknown>)) {
      check(INPUT_NAME.test(name), `${path}.inputs`, `${JSON.stringify(name)} is not a name of letters, digits and _`);
      check(typeof table === 'string' && table.length >= 1 && table.length <= 200, `${path}.inputs.${name}`, 'not a table name');
    }
    check(typeof o.query === 'string' && o.query.length <= MAX_SCRIPT_CHARS, `${path}.query`, `not text of at most ${MAX_SCRIPT_CHARS} characters`);
    check(o.script === null || (typeof o.script === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(o.script)), `${path}.script`, 'not null or a script id');
    check(isObject(o.as), `${path}.as`, 'not an object');
    const as = o.as as Record<string, unknown>;
    exactKeys(as, ['kind', 'schema', 'crs'], `${path}.as`);
    check(as.kind === 'table' || as.kind === 'points' || as.kind === 'holes', `${path}.as.kind`, 'not "table", "points" or "holes"');
    check(as.schema === null || (typeof as.schema === 'string' && as.schema.length >= 1 && as.schema.length <= 64), `${path}.as.schema`, 'not null or a schema id');
    check(as.crs === null || (typeof as.crs === 'string' && as.crs.length >= 1 && as.crs.length <= 4000), `${path}.as.crs`, 'not null or a coordinate system');
    check(typeof o.enabled === 'boolean', `${path}.enabled`, 'not true or false');
  }
  check(isObject(d.measurement), 'measurement', 'not an object');
  const measured = d.measurement as Record<string, unknown>;
  exactKeys(measured, ['points', 'on'], 'measurement');
  const points = measured.points;
  const on = measured.on;
  check(Array.isArray(points) && points.length <= MAX_MEASURE_POINTS, 'measurement.points', `not a list of at most ${MAX_MEASURE_POINTS} points`);
  for (const [k, p] of (points as unknown[]).entries()) check(Array.isArray(p) && p.length === 3 && p.every(isNum), `measurement.points.${k}`, 'not [x, y, z]');
  check(Array.isArray(on) && on.length === (points as unknown[]).length, 'measurement.on', 'not a list as long as the points');
  for (const [k, o] of (on as unknown[]).entries()) check(o === null || (typeof o === 'string' && o.length > 0 && o.length <= 500), `measurement.on.${k}`, 'not a layer id or null');

  check(isObject(d.charts) && Object.keys(d.charts).length <= MAX_CHARTS, 'charts', `not an object of at most ${MAX_CHARTS} charts`);
  for (const [id, c] of Object.entries(d.charts as Record<string, unknown>)) {
    const path = `charts.${id}`;
    check(/^[A-Za-z0-9_-]{1,64}$/.test(id), path, 'not an id of letters, digits, _ and -');
    check(isObject(c), path, 'not an object');
    const o = c as Record<string, unknown>;
    exactKeys(o, ['label', 'type', 'params'], path);
    check(typeof o.label === 'string' && o.label.length >= 1 && o.label.length <= 200, `${path}.label`, 'not a name of 1 to 200 characters');
    check(typeof o.type === 'string' && /^[a-z0-9-]{1,64}$/.test(o.type), `${path}.type`, 'not a chart type id');
    checkParams(o.params, `${path}.params`);
  }
  check(isObject(d.stacks) && Object.keys(d.stacks).length <= MAX_STACKS, 'stacks', `not an object of at most ${MAX_STACKS} stacks`);
  for (const [id, stack] of Object.entries(d.stacks as Record<string, unknown>)) {
    const path = `stacks.${id}`;
    check(/^[A-Za-z0-9_:-]{1,200}$/.test(id), path, 'not an item id');
    check(Array.isArray(stack) && stack.length <= MAX_STACK_STEPS, path, `not a list of at most ${MAX_STACK_STEPS} steps`);
    const seen = new Set<unknown>();
    (stack as unknown[]).forEach((step, k) => {
      const at = `${path}.${k}`;
      check(isObject(step), at, 'not an object');
      const o = step as Record<string, unknown>;
      exactKeys(o, ['id', 'type', 'enabled', 'params'], at);
      check(typeof o.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(o.id) && !seen.has(o.id), `${at}.id`, 'not an id of its own');
      seen.add(o.id);
      check(typeof o.type === 'string' && /^[a-z0-9-]{1,64}$/.test(o.type), `${at}.type`, 'not a step type id');
      check(typeof o.enabled === 'boolean', `${at}.enabled`, 'not true or false');
      checkParams(o.params, `${at}.params`);
    });
  }
  return x as unknown as ViewerDocument;
}

/** Typed parameters (a stack step's, a chart's): text, a number, true or false, or a list of names. */
function checkParams(params: unknown, path: string): void {
  check(isObject(params) && Object.keys(params).length <= 32, path, 'not an object of at most 32 parameters');
  for (const [name, v] of Object.entries(params as Record<string, unknown>)) {
    const ok =
      (typeof v === 'string' && v.length <= MAX_SCRIPT_CHARS) ||
      (typeof v === 'number' && Number.isFinite(v)) ||
      typeof v === 'boolean' ||
      (Array.isArray(v) && v.length <= 1000 && v.every((s) => typeof s === 'string' && s.length <= 200));
    check(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name) && ok, `${path}.${name}`, 'not a name with text, a number, true or false, or a list of names');
  }
}

const isPoint = (p: unknown): boolean => Array.isArray(p) && p.length === 2 && p.every((v) => typeof v === 'number' && Number.isFinite(v));

/** A footprint as JSON keeps it: finite numbers throughout, at most 1000 polygon vertices. */
function isFootprint(f: unknown): boolean {
  if (!isObject(f)) return false;
  const o = f as Record<string, unknown>;
  return (
    Array.isArray(o.corners) &&
    o.corners.length === 4 &&
    o.corners.every(isPoint) &&
    Array.isArray(o.polygon) &&
    o.polygon.length <= 1000 &&
    o.polygon.every(isPoint) &&
    Array.isArray(o.bbox) &&
    o.bbox.length === 4 &&
    o.bbox.every((v) => typeof v === 'number' && Number.isFinite(v)) &&
    isPoint(o.center) &&
    typeof o.groundMetersPerPixel === 'number' &&
    Number.isFinite(o.groundMetersPerPixel) &&
    typeof o.clipped === 'boolean' &&
    o.missesGround === false
  );
}

/** Null, or [low, high] of finite numbers with low < high. */
const isRange = (r: unknown): boolean =>
  r === null || (Array.isArray(r) && r.length === 2 && r.every((v) => typeof v === 'number' && Number.isFinite(v)) && r[0] < r[1]);

const CAMERA_KEYS = ['position', 'focalPoint', 'viewUp', 'viewAngle', 'parallel', 'parallelScale'];

/**
 * A document in the current shape. Version 1 kept surfaces, the two boundary line sets and the
 * remote layers apart; they become layers (the lines as {@link STATE_LINES} and {@link COUNTY_LINES},
 * which share v1's one drape target). Point layers saved before `colorBy` and `range` existed get
 * null for both, and mesh layers saved before `filter` get null for it. Anything else is returned as is, for validation to judge.
 */
export function upgradeDocument(x: unknown): unknown {
  // Documents from before groups have none.
  if (isObject(x) && x.v === 2) return withScaleBar(withPointColoring({ groups: [], fetched: {}, scripts: {}, modifiers: {}, stacks: {}, charts: {}, measurement: { points: [], on: [] }, ...x }));
  if (!isObject(x) || x.v !== 1) return x;
  const d = x as Record<string, unknown>;
  const layers: Record<string, unknown> = {};
  const remote: Record<string, unknown> = {};
  if (isObject(d.surfaces)) {
    for (const [id, s] of Object.entries(d.surfaces as Record<string, unknown>)) layers[id] = isObject(s) ? { kind: 'surface', ...s } : s;
  }
  const b = isObject(d.boundaries) ? (d.boundaries as Record<string, unknown>) : {};
  for (const [kind, id] of [['state', STATE_LINES], ['county', COUNTY_LINES]] as const) {
    const lines = b[kind];
    if (isObject(lines)) layers[id] = { kind: 'lines', ...lines, drapeTarget: b.drapeTarget ?? null, elevation: null };
  }
  if (isObject(d.remote)) {
    for (const [id, r] of Object.entries(d.remote as Record<string, unknown>)) {
      if (!isObject(r)) {
        remote[id] = r;
        continue;
      }
      const { outline, settings, ...display } = r as Record<string, unknown>;
      layers[id] = { kind: 'points', ...display };
      remote[id] = { outline, settings };
    }
  }
  return withScaleBar(withPointColoring({ v: 2, scene: d.scene, layers, remote, camera: d.camera, selectedLayers: [], logs: { ...DEFAULT_LOGS }, groups: [], fetched: {}, scripts: {}, modifiers: {}, stacks: {}, charts: {}, measurement: { points: [], on: [] } }));
}

/** Documents from before the scale bar have it hidden. */
function withScaleBar(d: Record<string, unknown>): Record<string, unknown> {
  if (!isObject(d.scene) || 'scaleBar' in d.scene) return d;
  return { ...d, scene: { ...d.scene, scaleBar: { ...DEFAULT_SCALE_BAR } } };
}

/** Point layers saved before they could be colored by a channel color by elevation. */
function withPointColoring(d: Record<string, unknown>): Record<string, unknown> {
  if (!isObject(d.layers)) return d;
  const layers: Record<string, unknown> = {};
  for (const [id, l] of Object.entries(d.layers as Record<string, unknown>)) {
    if (isObject(l) && l.kind === 'points' && !('colorBy' in l) && !('range' in l)) layers[id] = { ...l, colorBy: null, range: null };
    // Images saved before they could be drawn at their own heights are draped.
    else if (isObject(l) && l.kind === 'image' && !('height' in l)) layers[id] = { ...l, height: null };
    // Holes saved before they could be placed again are in their set's coordinate system.
    else if (isObject(l) && l.kind === 'hole' && !('crs' in l)) layers[id] = { ...l, crs: null };
    else if (isObject(l) && l.kind === 'mesh' && !('filter' in l)) layers[id] = { ...l, filter: null };
    else layers[id] = l;
  }
  return { ...d, layers };
}
