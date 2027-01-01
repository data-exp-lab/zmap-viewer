import '@kitware/vtk.js/Rendering/Profiles/Geometry';
import vtkGenericRenderWindow from '@kitware/vtk.js/Rendering/Misc/GenericRenderWindow';
import type { vtkColorTransferFunction } from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import type { vtkInteractorStyle } from '@kitware/vtk.js/Rendering/Core/InteractorStyle';
import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import { FieldAssociations } from '@kitware/vtk.js/Common/DataModel/DataSet/Constants';
import vtkOpenGLHardwareSelector from '@kitware/vtk.js/Rendering/OpenGL/HardwareSelector';
import type vtkOpenGLRenderWindow from '@kitware/vtk.js/Rendering/OpenGL/RenderWindow';
import { DATA_BASE_URL, DatasetMissingError, encodePath, loadDataset, type Dataset, type Fetch, type Surface } from '../data/dataset';
import { csvHeader, detectColumns, findHoleSchema, gridExtent, gridStats, holePolyline, holeTableHeader, propertySummary, readHoleTables, type Hole, type HoleSchema, type HoleSet, type HoleStation, type HoleStatus } from '@data-exp-lab/formats';
import { lonLatProjector, normalizeWkt } from '@data-exp-lab/geo';
import type { LayerData } from '@data-exp-lab/layers';
import type { LayerInfo } from '../data/layerData';
import { RemoteLayerController, type RemoteSource, type RemoteState, type RemoteView } from '@data-exp-lab/remote';
import type { DataLayout, DatasetLayout, HoleSetLayout } from '../data/layout';
import { entryDefaults, itemRecord, type DataReadContext, type DataType, type OpenedData, type StreamSink } from '../data/dataTypes';
import { readHoleFiles } from '../data/holeFiles';
import { createFullDetail, type DetailState } from './fullDetail';
import { dataDomain, type DataExtent, type HoleReach, layerBounds } from './domain';
import { holeScenePath } from './holePlace';
import { cellValue, detectRoles, rowRecord, summarizeColumn, type ColumnSummary, type ColumnTable } from '@data-exp-lab/tables';
import { pointsTable, type LayerTableSource, type StandaloneTable } from '../data/layerTables';
import type { StackStatus } from '../modifiers/stackRunner';
import type { StackItemKind } from '../modifiers/steps';
import { pointsFromTable } from '../data/pointTable';
import { tableToCsv, withLonLat } from '../modifiers/output';
import type { Change, Modifier } from '../model/document';
import type { Selection } from '@data-exp-lab/geo';
import { categoryColors, colorRanges, type DrapeTarget, meshColoring, meshFilter, type MeshFeature, FLAT_TARGET_ID, flatDrapeTarget, type HoleColoring, type Line2, lineTriangle, nearestSegment, type PointCloudData, projectLines, type Range, rasterHeightField, rasterValueRange, type ScaleMember, type ScreenSegment, unionBounds } from '@data-exp-lab/layers';
import type { BoundaryData } from './boundaries/boundaryData.ts';
import { applyColormap, applyElevationRange, buildElevationLut, cssGradient, HoleLayer, ImageLayer, LineLayer, MeasureLayer, MeshLayer, PointCloudLayer, ScaleBarLayer, SurfaceLayer, TiledImageLayer } from '@data-exp-lab/layers/vtk';
import { horizontalUnit, measurementRows, type PlacedLabel, segmentLength, scaleBarLabels, scaleBarSpec, thinLabels } from '@data-exp-lab/layers';
import type { Bounds, Vec3 } from '@data-exp-lab/core';
import { demElevations } from '../remote/dem/samples';
import { computeFootprint, crsName, type Footprint, type GeoRaster, openGeoTiff, type RasterCrs, sceneToRasterCrs, type SceneTransform, type ToRasterCrs } from '@data-exp-lab/geo';
import { loadSceneCrs, loadSceneTransform } from '../geo/sceneCrs.ts';
import type { Box, Point2 } from '@data-exp-lab/core';
import {
  attachNavigation,
  CameraMotion,
  cameraDistance,
  domainExtent,
  domainFrame,
  fromDomainFrame,
  leveled,
  look,
  NavigationController,
  orbit,
  orientation,
  pace,
  toDomainFrame,
  type CameraState,
  type DomainFrame,
  type NavigationHost,
  type Orientation,
} from '@data-exp-lab/navigation';
import { readCamera, VtkViewport, writeCamera } from '@data-exp-lab/navigation/vtk';
import { BACKGROUNDS, type Theme } from '../theme';
import { diffDocuments, everything, type DocumentDiff } from '../model/diff';
import {
  COUNTY_LINES,
  DEFAULT_LINES,
  defaultLayerSettings,
  DocumentError,
  documentFor,
  STATE_LINES,
  type DocumentTarget,
  type CollarSource,
  type HoleSettings,
  type LayerSettings,
  type LayerTarget,
  type ViewerDocument,
} from '../model/document';
import type { DocumentStore, Origin } from '../model/store';
import { FetchOutlineLayer, outlineToScene } from './fetchOutline';
import type { NavigationMode } from '../settings';
import { gridCoverage, unionBox, type Coverage, type LayerExtent, type ViewOutline } from './minimap';
import { freeNumber } from '../model/ids';

/** Origin of document changes the engine makes itself, such as recording the camera. */
export const ENGINE: Origin = 'engine';
/** Origin of a document set when a dataset loads: its camera is applied without animation. */
export const LOAD: Origin = 'load';

export type Legend = { range: [number, number]; gradient: string };

export interface RemoteRuntime {
  state: RemoteState<object>;
  /** The layer's own color scale, once it has data. */
  legend: Legend | null;
}

/** A layer as the UI lists it: what it is and where its data came from, and its loading state. */
export interface LayerStatus extends LayerInfo {
  /** Whether its data is there: bundled lines load the first time they are shown; remote layers fetch on request. */
  data: 'none' | 'loading' | 'ready' | 'error';
  error: string;
  /** An image's bands and, drawn by value (1 or 2 bands), the range of its values; once its data is in. */
  image?: ImageStatus;
  /** A hole's properties, with what each spans over the hole's set; one object per set. */
  hole?: HoleStatus;
  /** A point layer with channels: what they hold, and the scale of the one its points are colored by. */
  points?: PointsStatus;
  /** A mesh layer's size, its table's columns, and what its colors mean; once its data is in. */
  mesh?: MeshStatus;
  /** A layer whose features arrive one by one: how many are in; `active` while they are being read. */
  progress?: { done: number; total: number; active: boolean };
  /** What such a layer could not read, or left out. */
  warnings?: string[];
}

export interface MeshStatus {
  features: number;
  triangles: number;
  /** The columns of the layer's table, which features can be colored by. */
  columns: ColumnSummary[];
  /** Smallest and largest elevation drawn, feet; null without triangles. */
  zRange: [number, number] | null;
  /** The colormap in use (by elevation or a numeric property); null otherwise. */
  legend: Legend | null;
  /** Colored by a category property: each category and its color. */
  categories: { name: string; color: string }[] | null;
  /** How many of `features` the filter leaves shown. */
  shown: number;
  /** Columns the filter names that the table cannot apply, so those conditions hide nothing. */
  unknownFilter: string[];
}

export interface PointsStatus {
  channels: ColumnSummary[];
  /** The channel the points are colored by, or null for elevation. */
  coloredBy: string | null;
  /** The numeric scale the colors follow (elevation or a numeric channel); null for categories. */
  legend: Legend | null;
}

export interface ImageStatus {
  bands: number;
  /** Drawn from tiles; only a single image can be drawn at its own heights. */
  tiled: boolean;
  /** For a tiled image, as far as is known at opening (its statistics, or its coarsest overview). */
  valueRange: [number, number] | null;
}

/** What {@link SceneEngine.pick} found: scene CRS coordinates of the hit, and its elevation in feet. */
export type PickResult =
  /** On a surface's triangle, with the grid node nearest the hit and its value (NaN when empty). */
  | { kind: 'surface'; layer: string; x: number; y: number; z: number; node: { i: number; j: number }; value: number }
  /** A point layer's point, by its index in the layer's latest data. */
  | { kind: 'point'; layer: string; x: number; y: number; z: number; index: number }
  /** On a mesh's triangle; `feature` is its index in the layer's `features`, `row` its table row. */
  | { kind: 'mesh'; layer: string; x: number; y: number; z: number; feature: number; row: number };

/** The mesh feature picked in the scene, which is highlighted. */
export interface PickedFeature {
  layer: string;
  row: number;
  /** 'unavailable' for a layer that draws its features as published. */
  detail: DetailState | 'unavailable';
  /** Why full detail was not shown, or empty. */
  error: string;
}

/** What the engine derives from the data and the document; the UI shows it but never sets it. */
export interface EngineStatus {
  phase: 'loading' | 'ready' | 'missing' | 'error';
  error: string;
  datumWarning: string;
  /** Ids of a saved view that this viewer does not have. */
  ignoredIds: string[];
  /** Every layer, in display order: surfaces (the dataset's first), images, lines, then points. */
  layers: LayerStatus[];
  /** Surfaces lines can drape on, the flat plane first; empty without a coordinate system. */
  drapeTargets: { id: string; label: string }[];
  /** The range the surfaces' elevation colors span. */
  legend: Legend;
  /** By remote source id; empty without a coordinate system. */
  remote: Record<string, RemoteRuntime>;
  /** Tables that are no layer's: read from files ('put') or made by modifiers ('derived'). */
  tables: { id: string; label: string; rows: number; columns: number; origin: 'put' | 'derived' }[];
  /** How each modifier's last run went, by id. */
  modifiers: Record<string, ModifierRuntime>;
  /** How each item's modifier stack last ran, by the item's id. */
  stacks: Record<string, StackStatus>;
  /** Half extents of the domain in the domain frame, before vertical exaggeration. */
  extent: Vec3 | null;
  picked: PickedFeature | null;
  measure: MeasureStatus;
}

/** The measuring tool, on or off, and the readout of the path the document holds. */
export interface MeasureStatus {
  active: boolean;
  /** The document's measured path, scene coordinates, feet. */
  points: Vec3[];
  /** What each point is on: a layer's label (its id if it is gone), or null for something else drawn. */
  on: (string | null)[];
  /** With two points or more: the readout, label and value. */
  rows: [string, string][];
}

export interface ModifierRuntime {
  state: 'waiting' | 'running' | 'done' | 'error';
  /** What it made, or why it made nothing. */
  message: string;
  /** Problems with some rows, from the reader its output went through. */
  warnings: string[];
}

/** What {@link SceneEngine.sceneInfo} reports. */
export interface SceneInfo {
  /** The dataset's extent in scene units, elevations in feet. */
  bounds: Bounds;
  /** Null when the dataset has no coordinate system. */
  crs: { name: string; linearUnitMeters: number; datumWarning: string } | null;
  /** Longitude and latitude of the centre, degrees. */
  centerLonLat: [number, number] | null;
}

export interface EngineOptions {
  store: DocumentStore;
  baseUrl?: string;
  fetch?: Fetch;
  /** Applied when the dataset loads, for the layers and sources it has. */
  initialView?: ViewerDocument;
  /** Remote layers offered; each needs the dataset's coordinate system. */
  sources: RemoteSource<object>[];
  theme?: Theme;
  /** How the mouse moves the camera; map-style unless set. */
  navigation?: NavigationMode;
  /** Data types that read the layout's `data` entries, from the enabled plugins. */
  dataTypes?: readonly DataType[];
  /** Layouts of drilled-hole tables, tried in order when a hole set names none. */
  holeSchemas?: readonly HoleSchema[];
}

export type { NavigationMode };

const VIEW_CHANGED_INTERVAL_MS = 500;
/** While features arrive, how often the scene is redrawn and the layer's status published. */
const STREAM_REFRESH_MS = 250;
const KIND_ORDER = { surface: 0, mesh: 1, image: 2, lines: 3, points: 4, hole: 5 } as const;

/** The bundled lines: one JSON file holds both. */
const BUNDLED_LINES: { info: LayerInfo; key: 'state' | 'county' }[] = [
  { info: { id: STATE_LINES, label: 'State lines', kind: 'lines', origin: 'bundled' }, key: 'state' },
  { info: { id: COUNTY_LINES, label: 'County lines', kind: 'lines', origin: 'bundled' }, key: 'county' },
];

/** One layer: its description, its vtk.js view once it has one, and what its kind needs. */
interface LayerEntry {
  info: LayerInfo;
  /** Null until a surface or lines layer has data (a surface is built from its grid). */
  view: SurfaceLayer | PointCloudLayer | LineLayer | ImageLayer | TiledImageLayer | HoleLayer | MeshLayer | null;
  /** A surface's grid and statistics. */
  surface?: Surface;
  /** Lines in scene x/y. */
  lines?: Line2[];
  /** A point layer's latest points: the arrays its view draws, so keeping them costs nothing. */
  points?: PointCloudData;
  /** For data that loads the first time the layer is shown (bundled lines, dataset images). */
  load?: () => Promise<LayerData>;
  remote?: { controller: RemoteLayerController<object>; outline: FetchOutlineLayer; source: RemoteSource<object> };
  /** A kept fetch: what its data was fetched for (to tell when to fetch again), and the fetch running. */
  kept?: { key: string; job: AbortController | null };
  data: LayerStatus['data'];
  error: string;
  image?: ImageStatus;
  /** A single (untiled) image's raster, and the height field last made from it, by its settings and extent. */
  raster?: { raster: GeoRaster; toRaster: ToRasterCrs; heights?: { key: string; target: DrapeTarget | null } };
  /** A drilled hole and the set it belongs to. */
  hole?: { hole: Hole; set: HoleSet };
  /** A mesh layer's features and their table. */
  mesh?: { features: MeshFeature[]; table: ColumnTable | null; columns: ColumnSummary[]; unknownFilter: string[] };
  meshStatus?: MeshStatus;
  /** For a layout's `data` entry: its data type, and what it read once loaded. */
  dataType?: DataType;
  /** The settings its data type starts it with. */
  dataDefaults?: Partial<LayerSettings>;
  /** One per entry, so that the data type sees the same one for `extent` and `open`. */
  dataContext?: DataReadContext;
  opened?: OpenedData;
  /** The reading of `opened.stream`. */
  stream?: {
    job: AbortController | null;
    complete: boolean;
    done: number;
    total: number;
    warnings: string[];
    refresh?: ReturnType<typeof setTimeout>;
  };
  /** A point layer's channels and legend, as last published. */
  pointsStatus?: PointsStatus;
  /** Summaries of `points.channels`, kept while those channels are. */
  channelSummaries?: { of: PointCloudData['channels']; summaries: ColumnSummary[] };
  /** A points layer's own data while its modifier stack's result is drawn. */
  stackBase?: PointCloudData;
}

/**
 * The vtk.js scene. It draws what the document says, writes the camera back to it, and reports
 * what it derives (load state, legends, remote layer progress) through `status`. Nothing here
 * depends on Vue: any UI, or a remote peer through the store, can drive it.
 *
 * Every layer goes through one registry, whatever its origin: the dataset's surfaces, the remote
 * sources, the bundled boundary lines, and layers put in at run time ({@link putLayer}). Each kind
 * (surface, points, lines) has one way to be drawn and one shape of document entry.
 */
export class SceneEngine {
  private readonly store: DocumentStore;
  private readonly baseUrl: string;
  private readonly fetchFn: Fetch;
  private readonly initialView?: ViewerDocument;
  private readonly sources: RemoteSource<object>[];
  private readonly dataTypes: readonly DataType[];
  private readonly readScope = {};
  private readonly holeSchemas: readonly HoleSchema[];

  private grw: vtkGenericRenderWindow;
  private resizeObserver: ResizeObserver;
  private subscriptions: { unsubscribe(): void }[] = [];
  private unsubscribeStore: () => void;
  private interactionListeners = new Set<() => void>();
  private statusListeners = new Set<(s: EngineStatus) => void>();
  private current: EngineStatus = {
    phase: 'loading',
    error: '',
    datumWarning: '',
    ignoredIds: [],
    layers: [],
    drapeTargets: [],
    legend: { range: [0, 0], gradient: '' },
    remote: {},
    tables: [],
    modifiers: {},
    stacks: {},
    extent: null,
    picked: null,
    measure: { active: false, points: [], on: [], rows: [] },
  };

  private picked: { layer: string; row: number } | null = null;
  private readonly detail = createFullDetail((layer) => this.detailChanged(layer));

  private ready = false;
  private disposed = false;
  private readonly entries = new Map<string, LayerEntry>();
  private elevationLut: vtkColorTransferFunction | null = null;
  /** The domain of a dataset with no grid surfaces, fixed at load; null when grid surfaces give it. */
  private dataDomain: Bounds | null = null;
  private transform: SceneTransform | null = null;
  /** Origin for layers placed after loading (remote, lines, put): the center of the dataset. */
  private sceneOrigin: Vec3 = [0, 0, 0];
  /** Top of the shown point layers without stray spikes, for the flat drape plane. */
  private pointsTop: number | null = null;
  private flatTarget: DrapeTarget | null = null;
  /** Flat planes at layers' elevations, by elevation. */
  private readonly flatTargets = new Map<number, DrapeTarget>();
  /** Category colors by hole set and property, kept so a hole's coloring changes only when its property does. */
  private readonly categoryColors = new WeakMap<HoleSet, Map<string, Map<string, string>>>();
  private readonly holeStatuses = new WeakMap<HoleSet, HoleStatus>();
  /** Ground elevations at a set's collars from the DEM, fetched once per set when first asked for. */
  private readonly demCollars = new WeakMap<HoleSet, Promise<Map<Hole, number>>>();
  /** The data of a fetch just kept, for its new entry to take instead of fetching again. */
  private readonly keptData = new Map<string, LayerData>();
  /** The coordinate system each hole set's x and y were read in; null when none was given. */
  private readonly holeSetCrs = new WeakMap<HoleSet, string | null>();
  private crsLoad: Promise<void> | null = null;
  /** The coordinate system each hole was last placed in. */
  private readonly placedCrs = new WeakMap<Hole, string | null>();
  /** `base` is the table's own data while a modifier stack's result is shown as `table`. */
  private readonly standalone = new Map<string, StandaloneTable & { origin: 'put' | 'derived'; base?: ColumnTable }>();
  /** Set while a stack's result is being drawn, so the layer's own data is kept. */
  private stacking = false;
  private readonly projectors = new Map<string, (x: Float64Array, y: Float64Array) => void>();
  private bundledLines: Promise<BoundaryData> | null = null;
  /** The CRS has loaded or failed: lines and images can load (or report that they cannot). */
  private crsSettled = false;
  private lastViewChanged = 0;
  readonly motion: CameraMotion;

  private readonly container: HTMLElement;
  private selector: vtkOpenGLHardwareSelector | null = null;
  /** Rays and depth picks for navigation. */
  private readonly viewport: VtkViewport;
  readonly navigator: NavigationController;
  private navigationMode: NavigationMode = 'trackball';
  private detachNavigation: (() => void) | null = null;
  private readonly cameraListeners = new Set<(o: Orientation) => void>();
  private cameraFrame: number | null = null;
  private readonly frameListeners = new Set<() => void>();
  private frameRequest: number | null = null;
  /** Made, and its actors added, the first time it is shown. */
  private scaleBar: ScaleBarLayer | null = null;
  /** Made the first time something is measured. */
  private measureLayer: MeasureLayer | null = null;
  /** Surfaces' coverage for the minimap, worked out once per grid. */
  private coverage = new WeakMap<Surface, Coverage>();

  constructor(container: HTMLElement, opts: EngineOptions) {
    this.container = container;
    this.store = opts.store;
    this.baseUrl = opts.baseUrl ?? DATA_BASE_URL;
    this.fetchFn = opts.fetch ?? ((url, init) => fetch(url, init));
    this.initialView = opts.initialView;
    this.sources = opts.sources;
    this.dataTypes = opts.dataTypes ?? [];
    this.holeSchemas = opts.holeSchemas ?? [];

    this.grw = vtkGenericRenderWindow.newInstance({ background: BACKGROUNDS[opts.theme ?? 'dark'], listenWindowResize: false });
    this.grw.setContainer(container);
    this.grw.resize();
    this.resizeObserver = new ResizeObserver(() => {
      this.grw.resize();
      this.frameChanged();
      this.viewChanged();
    });
    this.resizeObserver.observe(container);
    this.viewport = new VtkViewport(this.grw.getRenderer(), this.grw.getApiSpecificRenderWindow() as vtkOpenGLRenderWindow, container);
    this.motion = new CameraMotion({
      get: () => this.worldCamera(),
      set: (c) => this.setWorldCamera(c),
      onSettle: () => {
        this.viewChanged();
        this.recordCamera();
      },
    });
    // The style, not the interactor, emits these for drag, wheel and pinch interactions.
    const style = this.grw.getInteractor().getInteractorStyle() as vtkInteractorStyle;
    this.subscriptions.push(
      style.onStartInteractionEvent(() => this.beginInteraction()),
      style.onEndInteractionEvent(() => this.endInteraction()),
    );
    const cameraSub = this.grw.getRenderer().getActiveCamera().onModified(() => this.cameraModified());
    if (cameraSub) this.subscriptions.push(cameraSub);
    this.navigator = new NavigationController(this.navigationHost());
    this.setNavigation(opts.navigation ?? 'map');
    this.unsubscribeStore = this.store.subscribe((doc, prev, _changes, origin) => {
      if (this.ready) this.applyDiff(diffDocuments(prev, doc), doc, origin);
    });
  }

  get status(): EngineStatus {
    return this.current;
  }

  get sceneTransform(): SceneTransform | null {
    return this.transform;
  }

  onStatus(listener: (s: EngineStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  private beginInteraction(): void {
    this.motion.stop();
    for (const l of this.interactionListeners) l();
  }

  private endInteraction(): void {
    this.viewChanged();
    this.recordCamera();
    if (this.navigationMode === 'map') void this.anchorFocalPoint();
  }

  /**
   * Moves the focal point along the line of sight onto what is drawn at the centre of the view, so
   * turns and tilts pivot there and saved views keep a focal point on the data. The view is unchanged.
   */
  private async anchorFocalPoint(): Promise<void> {
    const rect = this.container.getBoundingClientRect();
    const before = this.worldCamera();
    const hit = await this.pickWorld(rect.width / 2, rect.height / 2);
    const now = this.worldCamera();
    if (!hit || this.motion.moving || this.navigator.dragging || cameraDistance(before, now) > 0) return;
    const d = [now.focalPoint[0] - now.position[0], now.focalPoint[1] - now.position[1], now.focalPoint[2] - now.position[2]];
    const l = Math.hypot(d[0], d[1], d[2]) || 1;
    // The centre pixel's ray is the line of sight; keep the focal point on it exactly.
    const t = ((hit[0] - now.position[0]) * d[0] + (hit[1] - now.position[1]) * d[1] + (hit[2] - now.position[2]) * d[2]) / l;
    if (!(t > 0)) return;
    this.setWorldCamera({ ...now, focalPoint: [now.position[0] + (d[0] / l) * t, now.position[1] + (d[1] / l) * t, now.position[2] + (d[2] / l) * t] });
    this.recordCamera();
  }

  /** Switches between map-style navigation and vtk.js's trackball. */
  setNavigation(mode: NavigationMode): void {
    if (mode === this.navigationMode || this.disposed) return;
    this.navigationMode = mode;
    const interactor = this.grw.getInteractor();
    if (mode === 'map') {
      interactor.unbindEvents();
      this.detachNavigation = attachNavigation(this.container, this.navigator);
      // A trackball may have left the view rolled.
      if (this.ready) this.setWorldCamera(leveled(this.worldCamera()));
    } else {
      this.detachNavigation?.();
      this.detachNavigation = null;
      this.navigator.dispose();
      interactor.bindEvents(this.container);
    }
  }

  /** Heading and pitch of the view, after each change (at most once a frame). Calls back at once. */
  onCamera(listener: (o: Orientation) => void): () => void {
    this.cameraListeners.add(listener);
    listener(orientation(this.worldCamera()));
    return () => this.cameraListeners.delete(listener);
  }

  /** Calls back after each change to what is drawn or how it is seen, at most once a frame. */
  onFrame(listener: () => void): () => void {
    this.frameListeners.add(listener);
    return () => this.frameListeners.delete(listener);
  }

  private frameChanged(): void {
    if (this.frameRequest !== null || this.frameListeners.size === 0 || this.disposed) return;
    this.frameRequest = requestAnimationFrame(() => {
      this.frameRequest = null;
      if (this.disposed) return;
      for (const l of this.frameListeners) l();
    });
  }

  private cameraModified(): void {
    this.frameChanged();
    if (this.cameraFrame !== null || this.cameraListeners.size === 0) return;
    this.cameraFrame = requestAnimationFrame(() => {
      this.cameraFrame = null;
      if (this.disposed) return;
      const o = orientation(this.worldCamera());
      for (const l of this.cameraListeners) l(o);
    });
  }

  /**
   * Turns the view to `heading` and `pitch` (degrees; either kept if undefined) about what is at the
   * centre of the view, or in place when the centre shows nothing.
   */
  async orient(heading?: number, pitch?: number): Promise<void> {
    this.motion.stop();
    const rect = this.container.getBoundingClientRect();
    const pivot = await this.pickWorld(rect.width / 2, rect.height / 2);
    const c = this.worldCamera();
    const o = orientation(c);
    let dh = heading === undefined ? 0 : heading - o.heading;
    dh = ((dh % 360) + 540) % 360 - 180;
    const dp = pitch === undefined ? 0 : pitch - o.pitch;
    this.motion.jumpTo(pivot ? orbit(c, pivot, dh, dp, -90) : look(c, dh, dp));
  }

  private navigationHost(): NavigationHost {
    return {
      camera: () => this.worldCamera(),
      setCamera: (c) => this.setWorldCamera(c),
      animateTo: (c) => this.motion.jumpTo(c),
      ray: (px, py) => this.viewport.ray(px, py),
      pickPoint: (px, py) => this.pickWorld(px, py),
      speedScale: () => this.speedScale(),
      claimsDoubleClick: (px, py) => this.pickHole(px, py) !== null,
      begin: () => this.beginInteraction(),
      end: () => this.endInteraction(),
    };
  }

  /** Where the nearest drawn thing under a viewport pixel is, in drawn coordinates. */
  private async pickWorld(px: number, py: number): Promise<Vec3 | null> {
    if (!this.ready || this.disposed) return null;
    const hit = await this.viewport.pick(px, py);
    return this.disposed ? null : hit;
  }

  private speedScale(): number {
    return pace(this.worldCamera().position, this.sceneBounds(this.store.doc.scene.verticalExaggeration));
  }


  /** Called when the user starts moving the view. */
  onUserInteraction(listener: () => void): () => void {
    this.interactionListeners.add(listener);
    return () => this.interactionListeners.delete(listener);
  }

  async load(): Promise<void> {
    try {
      await this.loadScene();
    } catch (err) {
      console.error(err);
      if (err instanceof DatasetMissingError) this.update({ phase: 'missing' });
      else this.update({ phase: 'error', error: err instanceof Error ? err.message : String(err) });
    }
  }

  /** Applies a saved view to these layers; ids it does not have are reported in `status.ignoredIds`. */
  openView(view: ViewerDocument, origin: Origin): void {
    const { doc, ignored } = documentFor(this.documentTarget(), view);
    this.update({ ignoredIds: ignored });
    this.store.replace(doc, origin);
  }

  setTheme(theme: Theme): void {
    this.grw.getRenderer().setBackground(...BACKGROUNDS[theme]);
    this.render();
  }

  /** The document with the camera as it is now. */
  snapshot(): ViewerDocument {
    this.recordCamera();
    return this.store.doc;
  }

  resetCamera(): void {
    this.motion.stop();
    this.applyDefaultCamera();
    this.recordCamera();
  }

  /** The camera in the domain frame, for peers. */
  readonly camera = {
    get: (): CameraState => toDomainFrame(this.worldCamera(), this.frame()),
    jumpTo: (c: CameraState): void => this.motion.jumpTo(fromDomainFrame(c, this.frame())),
    track: (c: CameraState): void => this.motion.track(fromDomainFrame(c, this.frame())),
    stop: (): void => this.motion.stop(),
  };

  fetchRemote(id: string): void {
    const remote = this.entries.get(id)?.remote;
    if (!remote) return;
    const state = remote.controller.state;
    // Fetch first, so that showing the layer does not start a second plan.
    void remote.controller.fetch({ confirmed: state.status === 'over-budget' && state.planCurrent });
    this.store.set(['layers', id, 'visible'], true, ENGINE);
  }

  checkRemote(id: string): void {
    void this.entries.get(id)?.remote?.controller.check();
  }

  cancelRemote(id: string): void {
    this.entries.get(id)?.remote?.controller.cancel();
  }

  /**
   * Adds a layer, or replaces the data of one added this way, from Python, a file or an analysis.
   * A new layer gets a document entry with its kind's defaults; a replaced one keeps its settings.
   * Lines in lon/lat need the coordinate system. Throws if the id belongs to another origin or kind.
   */
  putLayer(info: Omit<LayerInfo, 'origin'>, data: LayerData): void {
    if (!this.ready || this.disposed) throw new Error('the scene is not ready');
    if (typeof info.id !== 'string' || info.id === '' || info.id.length > 200) throw new Error('a layer needs an id');
    if (info.kind !== data.kind) throw new Error(`layer ${info.id}: data is ${data.kind}, not ${info.kind}`);
    const existing = this.entries.get(info.id);
    if (existing && (existing.info.origin !== 'put' || existing.info.kind !== info.kind)) {
      throw new Error(`layer ${info.id} already exists as a ${existing.info.origin} ${existing.info.kind} layer`);
    }
    const entry = existing ?? this.register({ ...info, origin: 'put' });
    entry.info = { ...info, origin: 'put' };
    const settings = this.store.doc.layers[info.id];
    // A layer put in is shown, whatever its kind's default (remote points start hidden).
    if (settings?.kind !== info.kind) this.store.set(['layers', info.id], { ...defaultLayerSettings(info.kind), visible: true }, ENGINE);
    try {
      this.setLayerData(entry, data);
    } catch (err) {
      // A new layer whose data cannot be shown leaves nothing behind.
      if (!existing) this.removeLayer(info.id);
      throw err;
    }
  }

  /**
   * Keeps what a remote layer has fetched as a layer of its own, named `<source>-<n>` for now: the
   * same data, its own settings, and in the document what to fetch it again with. Returns its id.
   */
  keepFetch(sourceId: string): string {
    const entry = this.entries.get(sourceId);
    const fetchedFor = entry?.remote?.controller.fetchedFor;
    const data = this.layerData(sourceId);
    if (!entry?.remote || !fetchedFor || !data) throw new Error(`${sourceId} has nothing fetched to keep`);
    if (fetchedFor.footprint.missesGround) throw new Error('the fetch was not for a view of the ground');
    const doc = this.store.doc;
    const n = freeNumber((k) => `${sourceId}-${k}`, (id) => this.entries.has(id) || id in doc.layers);
    const id = `${sourceId}-${n}`;
    const settings: Record<string, number | boolean> = {};
    for (const [k, v] of Object.entries(fetchedFor.settings)) if ((typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean') settings[k] = v;
    this.keptData.set(id, data);
    const display = doc.layers[sourceId];
    this.store.apply(
      [
        { path: ['layers', id], value: { ...(display ?? defaultLayerSettings(entry.info.kind)), visible: true } },
        { path: ['fetched', id], value: { source: sourceId, label: `${entry.remote.source.label} ${n}`, footprint: structuredClone(fetchedFor.footprint), settings } },
      ],
      ENGINE,
    );
    return id;
  }

  /** Takes out a kept fetch and its document entries. */
  removeFetched(id: string): void {
    const doc = this.store.doc;
    if (!(id in doc.fetched)) throw new Error(`no kept fetch ${id}`);
    const { [id]: _f, ...fetched } = doc.fetched;
    const { [id]: _l, ...layers } = doc.layers;
    this.store.apply(
      [
        { path: ['fetched'], value: fetched },
        { path: ['layers'], value: layers },
        { path: ['selectedLayers'], value: doc.selectedLayers.filter((s) => s !== id) },
        { path: ['groups'], value: doc.groups.map((g) => ({ ...g, layers: g.layers.filter((l) => l !== id) })).filter((g) => g.layers.length > 0) },
      ],
      ENGINE,
    );
  }

  /** A kept fetch's entry follows the document: made, renamed, fetched again or taken out. */
  private applyFetched(id: string, doc: ViewerDocument): void {
    const f = doc.fetched[id];
    let entry = this.entries.get(id);
    if (!f) {
      if (entry?.info.origin !== 'fetched') return;
      entry.kept?.job?.abort();
      this.removeView(entry);
      this.entries.delete(id);
      if (entry.info.kind === 'points') this.pointsTopChanged();
      this.colorScalesChanged();
      this.publishLayers();
      this.render();
      return;
    }
    const source = this.sources.find((s) => s.id === f.source);
    // Sources come with the coordinate system; createRemoteLayers applies kept fetches then.
    if (!source || !this.transform || (entry && entry.info.origin !== 'fetched')) return;
    if (!entry) {
      entry = this.register({ id, label: f.label, kind: source.kind, origin: 'fetched', attribution: source.attribution });
      if (source.kind === 'points') this.attachView(entry, new PointCloudLayer(id, f.label));
    }
    if (entry.info.label !== f.label) {
      entry.info = { ...entry.info, label: f.label };
      this.publishLayers();
    }
    const key = JSON.stringify([f.source, f.footprint, f.settings]);
    if (entry.kept?.key === key) return;
    entry.kept?.job?.abort();
    const data = this.keptData.get(id);
    this.keptData.delete(id);
    if (data) {
      entry.kept = { key, job: null };
      this.setLayerData(entry, data);
      return;
    }
    const job = new AbortController();
    entry.kept = { key, job };
    void this.fetchKept(entry, source, f, job);
  }

  private async fetchKept(entry: LayerEntry, source: RemoteSource<object>, f: ViewerDocument['fetched'][string], job: AbortController): Promise<void> {
    entry.data = 'loading';
    entry.error = '';
    this.publishLayers();
    try {
      const ctx = { transform: this.transform!, origin: this.sceneOrigin, fetch: (url: string, init?: RequestInit) => fetch(url, init) };
      const settings = { ...source.defaultSettings, ...f.settings };
      const plan = await source.plan(f.footprint, settings, ctx, job.signal);
      const data = await source.fetch(plan, ctx, job.signal, () => {});
      if (job.signal.aborted || this.disposed) return;
      this.setLayerData(entry, data);
    } catch (err) {
      if (job.signal.aborted || this.disposed) return;
      entry.data = 'error';
      entry.error = err instanceof Error ? err.message : String(err);
      this.publishLayers();
    } finally {
      if (entry.kept?.job === job) entry.kept.job = null;
    }
  }

  /** Every table there is now (the layers' and the standalone ones), for SQL and Python. */
  tableSource(): LayerTableSource {
    return {
      layers: this.current.layers,
      dataTable: (id) => this.dataTable(id),
      layerData: (id) => this.layerData(id),
      transform: this.transform,
      holePath: (hole, set) => {
        try {
          return this.holeStations(hole, this.placedCrs.get(hole) ?? this.holeSetCrs.get(set) ?? null);
        } catch {
          return null;
        }
      },
      tables: [...this.standalone.values()],
    };
  }

  /** Adds a table that is no layer's, or replaces one added so (a CSV read as it is). */
  putTable(id: string, label: string, table: ColumnTable): void {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error('a table id is 1 to 64 letters, digits, _ and -');
    const existing = this.standalone.get(id);
    if (existing?.origin === 'derived' || id in this.store.doc.modifiers) throw new Error(`table ${id} is a modifier's output`);
    this.standalone.set(id, { id, label, table, origin: 'put' });
    this.publishTables();
  }

  removeTable(id: string): void {
    if (this.standalone.get(id)?.origin !== 'put') throw new Error(`no table ${id} to remove`);
    this.standalone.delete(id);
    this.publishTables();
  }

  /**
   * An item's data before its modifier stack: a points layer's points as a table (x, y, z in scene
   * feet, and its channels), or else a table's own. `token` changes when the data does. Null when
   * there is no such item, or it has no data yet.
   */
  stackInput(id: string): { kind: StackItemKind; table: ColumnTable; token: object } | null {
    const entry = this.entries.get(id);
    if (entry?.info.kind === 'points') {
      const points = entry.stackBase ?? entry.points;
      return points ? { kind: 'points', table: pointsTable(points), token: points } : null;
    }
    if (entry) return null;
    const t = this.standalone.get(id);
    if (!t) return null;
    const base = t.base ?? t.table;
    return { kind: 'table', table: base, token: base };
  }

  /** Shows a stack's result in place of an item's own data, or (null) the item's own data again. Throws if the result cannot be drawn. */
  setStackOutput(id: string, result: ColumnTable | null): void {
    const entry = this.entries.get(id);
    if (entry?.info.kind === 'points') {
      const base = entry.stackBase ?? entry.points;
      if (!base) return;
      const points = result ? pointsFromTable(result, {}, this.transform).points : base;
      this.stacking = true;
      try {
        this.setLayerData(entry, { kind: 'points', points });
      } finally {
        this.stacking = false;
      }
      entry.stackBase = result ? base : undefined;
      this.colorScalesChanged();
      this.publishLayers();
      this.render();
      return;
    }
    const t = this.standalone.get(id);
    if (!t) return;
    const base = t.base ?? t.table;
    this.standalone.set(id, { ...t, table: result ?? base, base: result ? base : undefined });
    this.publishTables();
  }

  setStackStatus(id: string, status: StackStatus | null): void {
    const { [id]: _, ...rest } = this.current.stacks;
    this.update({ stacks: status ? { ...rest, [id]: status } : rest });
  }

  /** How a modifier's run is going, for the panels; null when it is gone. */
  setModifierStatus(id: string, runtime: ModifierRuntime | null): void {
    const { [id]: _, ...rest } = this.current.modifiers;
    this.update({ modifiers: runtime ? { ...rest, [id]: runtime } : rest });
  }

  /**
   * Makes modifier `id`'s result into its output: a table, points (`<id>`) or holes (`<id>:<hole>`,
   * grouped as `<id>`). A null result takes the output away; with `forget` its layers' settings
   * go too (the modifier is gone or off), otherwise they are kept for when it has a result again.
   * Returns what was made, in words, and the reader's warnings.
   */
  setModifierOutput(id: string, label: string, as: Modifier['as'], result: ColumnTable | null, forget = false): { summary: string; warnings: string[] } {
    return this.setOutput(id, label, as, result, 'derived', forget);
  }

  /**
   * Puts in a table made somewhere else (Python) as a table, points or holes, as a modifier's output
   * is made; a later call with the same id replaces it. Returns what was made and the reader's warnings.
   */
  putFromTable(id: string, label: string, as: Modifier['as'], table: ColumnTable): { summary: string; warnings: string[] } {
    if (!this.ready || this.disposed) throw new Error('the scene is not ready');
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error('an id is 1 to 64 letters, digits, _ and -');
    if (id in this.store.doc.modifiers) throw new Error(`${id} is a modifier's output`);
    for (const e of this.entries.values()) {
      if ((e.info.id === id || e.info.group?.id === id) && e.info.origin !== 'put') throw new Error(`${id} is already a ${e.info.origin} layer`);
    }
    if (this.standalone.get(id)?.origin === 'derived') throw new Error(`table ${id} is a modifier's output`);
    // One id, one kind: a put of another kind replaces what was there.
    if (as.kind !== 'table' && this.standalone.get(id)?.origin === 'put') this.removeTable(id);
    const single = this.entries.get(id);
    if (single?.info.origin === 'put' && (as.kind !== 'points' || single.info.kind !== 'points')) this.removeLayer(id);
    return this.setOutput(id, label, as, table, 'put', false);
  }

  /** Puts in a hole set read from CSV files (a collar and interval tables, say), as a dataset's is read. */
  putHoleFiles(id: string, label: string, files: readonly { name: string; text: string }[], schema: string | null, crs: string | null = null): { summary: string; warnings: string[] } {
    if (!this.ready || this.disposed) throw new Error('the scene is not ready');
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error('an id is 1 to 64 letters, digits, _ and -');
    for (const e of this.entries.values()) {
      if ((e.info.id === id || e.info.group?.id === id) && e.info.origin !== 'put') throw new Error(`${id} is already a ${e.info.origin} layer`);
    }
    return this.setOutput(id, label, { kind: 'holes', schema, crs }, null, 'put', false, files);
  }

  /** Takes out what {@link putFromTable} or {@link putLayer} put in with this id, or a table put in. Throws if there is none. */
  removePut(id: string): void {
    if (this.standalone.get(id)?.origin === 'put') return this.removeTable(id);
    const entries = [...this.entries.values()].filter((e) => e.info.origin === 'put' && (e.info.id === id || e.info.group?.id === id));
    if (entries.length === 0) throw new Error(`nothing put in as ${id}`);
    if (entries.length === 1 && entries[0].info.id === id && !entries[0].info.group) return this.removeLayer(id);
    this.setOutput(id, id, { kind: 'holes', schema: null, crs: null }, null, 'put', true);
  }

  private setOutput(
    id: string,
    label: string,
    as: Modifier['as'],
    result: ColumnTable | null,
    origin: 'derived' | 'put',
    forget: boolean,
    holeFiles?: readonly { name: string; text: string }[],
  ): { summary: string; warnings: string[] } {
    const owned = (e: LayerEntry): boolean => e.info.origin === origin && (e.info.id === id || e.info.group?.id === id);
    const old = [...this.entries.values()].filter(owned);
    const made: { info: LayerInfo; data: LayerData }[] = [];
    let table: ColumnTable | null = null;
    let warnings: string[] = [];
    if (result && as.kind === 'table') table = result;
    else if (result && as.kind === 'points') {
      let source = result;
      let options = {};
      if (as.crs) {
        const roles = detectRoles(result.columns.map((c) => c.name));
        if (!roles.x || !roles.y) throw new Error('a coordinate system was given, but the result has no x and y columns');
        const lonLat = withLonLat(result, roles.x, roles.y, this.projector(as.crs));
        source = lonLat.table;
        options = { lon: lonLat.lon, lat: lonLat.lat };
      }
      const points = pointsFromTable(source, options, this.transform);
      warnings = points.warnings;
      made.push({ info: { id, label, kind: 'points', origin }, data: { kind: 'points', points: points.points } });
    } else if ((result || holeFiles) && as.kind === 'holes') {
      const files = holeFiles ?? [{ name: label, text: tableToCsv(result!) }];
      const schema = as.schema ? this.holeSchemas.find((s) => s.id === as.schema) : findHoleSchema(this.holeSchemas, files.map((f) => csvHeader(f.text)));
      if (as.schema && !schema) throw new Error(`no hole schema ${as.schema}; is its plugin turned on?`);
      const crs = as.crs ?? schema?.crs ?? null;
      const set = readHoleTables(files, { schema: schema ?? undefined, toLonLat: crs ? this.projector(crs) : undefined });
      this.holeSetCrs.set(set, crs);
      warnings = set.warnings;
      const group = { id, label };
      for (const hole of set.holes) made.push({ info: { id: `${id}:${hole.id}`, label: hole.id, kind: 'hole', origin, group }, data: { kind: 'hole', hole, set } });
    }

    const keep = new Set(made.map((m) => m.info.id));
    for (const e of old) {
      if (keep.has(e.info.id) && e.info.kind === made.find((m) => m.info.id === e.info.id)?.info.kind) continue;
      e.kept?.job?.abort();
      this.removeView(e);
      this.entries.delete(e.info.id);
    }
    const doc = this.store.doc;
    const layers = { ...doc.layers };
    let layersChanged = false;
    if (forget || made.length > 0 || table) {
      for (const lid of Object.keys(layers)) {
        if ((lid === id || lid.startsWith(`${id}:`)) && !keep.has(lid)) {
          delete layers[lid];
          layersChanged = true;
        }
      }
    }
    for (const m of made) {
      const s = layers[m.info.id];
      if (s?.kind !== m.info.kind) {
        layers[m.info.id] = { ...defaultLayerSettings(m.info.kind), visible: true };
        layersChanged = true;
      }
    }
    if (layersChanged) {
      const changes: Change[] = [{ path: ['layers'], value: layers }];
      const gone = (l: string): boolean => !(l in layers);
      if (doc.selectedLayers.some(gone)) changes.push({ path: ['selectedLayers'], value: doc.selectedLayers.filter((l) => !gone(l)) });
      if (doc.groups.some((g) => g.layers.some(gone))) {
        changes.push({ path: ['groups'], value: doc.groups.map((g) => ({ ...g, layers: g.layers.filter((l) => !gone(l)) })).filter((g) => g.layers.length > 0) });
      }
      this.store.apply(changes, ENGINE);
    }
    for (const m of made) {
      const entry = this.entries.get(m.info.id) ?? this.register(m.info);
      entry.info = m.info;
      if (m.data.kind === 'hole' && !this.crsSettled) {
        // Placing holes waits for the coordinate system, as the dataset's own do.
        const data = m.data;
        entry.load = async () => data;
      } else if (m.data.kind === 'hole') {
        // The data is here already: ready now, so tables and Python see it at once.
        this.setLayerData(entry, m.data);
      } else {
        if (!entry.view && m.data.kind === 'points') this.attachView(entry, new PointCloudLayer(m.info.id, label));
        this.setLayerData(entry, m.data);
      }
      this.applyLayer(m.info.id, Object.keys(this.store.doc.layers[m.info.id] ?? {}), this.store.doc);
    }

    const had = this.standalone.get(id);
    if (table) this.standalone.set(id, { id, label, table, origin });
    else if (had?.origin === origin) this.standalone.delete(id);
    if (table || had) this.publishTables();
    if (old.some((e) => e.info.kind === 'points') || made.some((m) => m.info.kind === 'points')) this.pointsTopChanged();
    this.colorScalesChanged();
    this.publishLayers();
    this.render();
    const n = (k: number, one: string): string => `${k.toLocaleString()} ${one}${k === 1 ? '' : 's'}`;
    const summary = holeFiles
      ? `${n(made.length, 'hole')} from ${n(holeFiles.length, 'file')}.`
      : !result
      ? ''
      : as.kind === 'table'
        ? `A table of ${n(result.rows, 'row')}.`
        : as.kind === 'holes'
          ? `${n(made.length, 'hole')} from ${n(result.rows, 'row')}.`
          : `${n(made[0]?.data.kind === 'points' ? made[0].data.points.elevations.length : 0, 'point')} from ${n(result.rows, 'row')}.`;
    return { summary, warnings };
  }

  private publishTables(): void {
    this.update({
      tables: [...this.standalone.values()].map((t) => ({ id: t.id, label: t.label, rows: t.table.rows, columns: t.table.columns.length, origin: t.origin })),
    });
  }

  /** Removes a layer added with {@link putLayer}, and its document entry. */
  removeLayer(id: string): void {
    const entry = this.entries.get(id);
    if (!entry || entry.info.origin !== 'put') throw new Error(`no layer ${id} to remove`);
    this.removeView(entry);
    this.entries.delete(id);
    const { [id]: _removed, ...layers } = this.store.doc.layers;
    this.store.apply(
      [
        { path: ['layers'], value: layers },
        { path: ['selectedLayers'], value: this.store.doc.selectedLayers.filter((s) => s !== id) },
      ],
      ENGINE,
    );
    if (entry.info.kind === 'surface') this.surfacesChanged();
    if (entry.info.kind === 'points') this.pointsTopChanged();
    this.colorScalesChanged();
    this.publishLayers();
    this.render();
  }

  /** A surface layer's grid, for analysis and for sending to Python. */
  surfaceGrid(id: string): Surface | null {
    return this.entries.get(id)?.surface ?? null;
  }

  /**
   * A layer's current data, for analysis and for sending to Python: a surface's grid, a point
   * layer's latest points (a remote layer's last fetch), lines in scene x/y. Null when the layer
   * has none yet, and for images, whose pixels are not kept once drawn (whole images can be
   * hundreds of megabytes; whoever put one in, or the dataset's file, has them).
   */
  layerData(id: string): LayerData | null {
    const entry = this.entries.get(id);
    if (!entry) return null;
    switch (entry.info.kind) {
      case 'surface':
        return entry.surface ? { kind: 'surface', grid: entry.surface.grid } : null;
      case 'points':
        return entry.points ? { kind: 'points', points: entry.points } : null;
      case 'lines':
        return entry.lines ? { kind: 'lines', lines: entry.lines, coordinates: 'scene' } : null;
      case 'image':
        return null;
      case 'hole':
        return entry.hole ? { kind: 'hole', ...entry.hole } : null;
      case 'mesh':
        return entry.mesh ? { kind: 'mesh', features: entry.mesh.features, table: entry.mesh.table } : null;
    }
  }

  /** Holes known to the scene, by layer id: their data, for the log view and for sorting by metadata. */
  holes(ids?: readonly string[]): { id: string; hole: Hole; set: HoleSet }[] {
    const out: { id: string; hole: Hole; set: HoleSet }[] = [];
    for (const id of ids ?? this.entries.keys()) {
      const e = this.entries.get(id);
      if (e?.hole) out.push({ id, ...e.hole });
    }
    return out;
  }

  /**
   * Null until the CRS is loaded. The ground in view is clipped to the dataset's extent. `maxDistance`
   * is in scene units; by default, corners past the horizon reach across the whole extent.
   */
  viewFootprint(maxDistance?: number, groundFt?: number): Footprint | null {
    const transform = this.transform;
    if (!transform || !this.hasDomain()) return null;
    const b = this.sceneBounds(1);
    const domain: Box = [b[0], b[1], b[2], b[3]];
    const [width, height] = this.grw.getApiSpecificRenderWindow().getSize();
    if (!width || !height) return null;
    const camera = this.grw.getRenderer().getActiveCamera();
    return computeFootprint({
      camera: {
        position: camera.getPosition(),
        focalPoint: camera.getFocalPoint(),
        viewUp: camera.getViewUp(),
        viewAngle: camera.getViewAngle(),
        parallelProjection: camera.getParallelProjection(),
        parallelScale: camera.getParallelScale(),
      },
      viewport: { width, height },
      verticalExaggeration: this.store.doc.scene.verticalExaggeration,
      groundFt,
      maxDistance: maxDistance ?? 2 * Math.hypot(b[1] - b[0], b[3] - b[2]),
      linearUnitMeters: transform.linearUnitMeters,
      domain,
    });
  }

  /** Where each layer with data lies on the ground, in scene x/y, for the minimap. */
  layerExtents(): LayerExtent[] {
    const out: LayerExtent[] = [];
    for (const entry of this.entries.values()) {
      const view = entry.view;
      if (!view) continue;
      let box: Box | null = null;
      let line: Point2[] | undefined;
      if (view instanceof HoleLayer) {
        const points = view.ends.map(([x, y]): Point2 => [x, y]);
        box = unionBox(points.map(([x, y]): Box => [x, x, y, y]));
        if (box && (box[0] !== box[1] || box[2] !== box[3])) line = points;
      } else if (view instanceof MeshLayer) {
        const b = this.meshExtent(entry, view);
        box = b[0] <= b[1] ? [b[0], b[1], b[2], b[3]] : null;
      } else {
        box = unionBox(
          view.actors
            .map((a) => a.getBounds())
            .filter((b) => b[0] <= b[1] && b[2] <= b[3])
            .map((b): Box => [b[0], b[1], b[2], b[3]]),
        );
      }
      if (!box) continue;
      let coverage = entry.surface && this.coverage.get(entry.surface);
      if (entry.surface && !coverage) {
        coverage = gridCoverage(entry.surface.grid);
        this.coverage.set(entry.surface, coverage);
      }
      out.push({
        id: entry.info.id,
        label: entry.info.label,
        kind: entry.info.kind,
        visible: this.store.doc.layers[entry.info.id]?.visible ?? false,
        reference: entry.info.origin === 'bundled',
        box: entry.surface ? gridExtent(entry.surface.grid) : box,
        ...(coverage ? { coverage } : {}),
        ...(line ? { line } : {}),
      });
    }
    return out.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
  }

  /** The camera seen from above: where it stands, which way it faces, and the ground in view. */
  viewOutline(): ViewOutline {
    const c = this.worldCamera();
    // On a plane at the height the camera looks at, which in map mode is the ground under the centre,
    // and not clipped to the data, so that its shape shows the camera's tilt.
    const footprint = this.viewFootprint(undefined, c.focalPoint[2] / this.store.doc.scene.verticalExaggeration);
    return {
      eye: [c.position[0], c.position[1]],
      heading: orientation(c).heading,
      polygon: footprint && !footprint.missesGround ? footprint.corners : [],
    };
  }

  /** About the scene, for the settings' summary; null before the dataset is in. */
  sceneInfo(): SceneInfo | null {
    if (!this.hasDomain()) return null;
    const b = this.sceneBounds(1);
    const t = this.transform;
    const center = t ? t.sceneToLonLat((b[0] + b[1]) / 2, (b[2] + b[3]) / 2) : null;
    return {
      bounds: b,
      crs: t ? { name: crsName(t.definition.prjText), linearUnitMeters: t.linearUnitMeters, datumWarning: t.datumWarning ?? '' } : null,
      centerLonLat: center && Number.isFinite(center[0]) ? [center[0], center[1]] : null,
    };
  }

  /** Multiplies flying and wheel-zoom speed in map navigation. */
  setMoveSpeed(factor: number): void {
    this.navigator.speedFactor = factor;
  }

  /** Moves the camera across the ground, keeping its height and direction, so that it looks at (x, y). */
  centerOn(x: number, y: number): void {
    const c = this.worldCamera();
    const dx = x - c.focalPoint[0];
    const dy = y - c.focalPoint[1];
    this.motion.jumpTo({
      ...c,
      position: [c.position[0] + dx, c.position[1] + dy, c.position[2]],
      focalPoint: [c.focalPoint[0] + dx, c.focalPoint[1] + dy, c.focalPoint[2]],
    });
  }

  /**
   * The data under pixel (px, py) of the viewport, in CSS pixels from its top-left: the nearest drawn
   * surface or point, as vtk.js's hardware selector sees it. For selection and analysis; the UI does
   * not use it yet.
   */
  async pick(px: number, py: number): Promise<PickResult | null> {
    if (!this.ready || this.disposed) return null;
    const view = this.grw.getApiSpecificRenderWindow();
    const renderer = this.grw.getRenderer();
    const rect = this.container.getBoundingClientRect();
    const [width, height] = view.getSize();
    if (!rect.width || !rect.height) return null;
    // Display coordinates: device pixels from the bottom-left.
    const x = Math.round((px / rect.width) * width);
    const y = Math.round((1 - py / rect.height) * height);
    if (!this.selector) {
      // The scene renders with WebGL (GenericRenderWindow's default).
      this.selector = vtkOpenGLHardwareSelector.newInstance();
      this.selector.attach(view as vtkOpenGLRenderWindow, renderer);
      this.selector.setFieldAssociation(FieldAssociations.FIELD_ASSOCIATION_CELLS);
    }
    const [node] = await this.selector.selectAsync(renderer, x, y, x, y);
    const { prop, attributeID: cell } = node?.getProperties() ?? {};
    if (!prop || cell === undefined || this.disposed) return null;

    const entry = [...this.entries.values()].find((e) => e.view?.actors.includes(prop as vtkActor));
    if (!entry) return null;
    if (entry.view instanceof SurfaceLayer && entry.surface) {
      const corners = entry.view.cellTriangle(cell);
      if (!corners) return null;
      // The ray through the selected pixel's center, near to far plane, in scene coordinates
      // (exaggeration undone). The selector reports what is drawn at the center.
      const ve = this.store.doc.scene.verticalExaggeration;
      const scene = (p: number[]): Vec3 => [p[0], p[1], p[2] / ve];
      const [cx, cy] = [x + 0.5, y + 0.5];
      const hit = lineTriangle(scene(view.displayToWorld(cx, cy, 0, renderer)), scene(view.displayToWorld(cx, cy, 1, renderer)), ...corners);
      if (!hit) return null;
      const { grid } = entry.surface;
      const i = Math.min(grid.nx - 1, Math.max(0, Math.round((hit.point[0] - grid.xmin) / grid.dx)));
      const j = Math.min(grid.ny - 1, Math.max(0, Math.round((hit.point[1] - grid.ymin) / grid.dy)));
      const [hx, hy, hz] = hit.point;
      return { kind: 'surface', layer: entry.info.id, x: hx, y: hy, z: hz, node: { i, j }, value: grid.values[j * grid.nx + i] };
    }
    if (entry.view instanceof PointCloudLayer) {
      const p = entry.view.pointAt(cell);
      return p && { kind: 'point', layer: entry.info.id, x: p[0], y: p[1], z: p[2], index: cell };
    }
    if (entry.view instanceof MeshLayer && entry.mesh) {
      const corners = entry.view.cellTriangle(prop, cell);
      const row = entry.view.rowOf(prop);
      if (!corners || row === null) return null;
      const ve = this.store.doc.scene.verticalExaggeration;
      const scene = (p: number[]): Vec3 => [p[0], p[1], p[2] / ve];
      const [cx, cy] = [x + 0.5, y + 0.5];
      const hit = lineTriangle(scene(view.displayToWorld(cx, cy, 0, renderer)), scene(view.displayToWorld(cx, cy, 1, renderer)), ...corners);
      if (!hit) return null;
      const feature = entry.mesh.features.findIndex((f) => f.row === row);
      const [hx, hy, hz] = hit.point;
      return { kind: 'mesh', layer: entry.info.id, x: hx, y: hy, z: hz, feature, row };
    }
    return null;
  }

  /**
   * The shown hole drawn nearest pixel (px, py) of the viewport (CSS pixels from its top-left),
   * within `tolerance` pixels. Holes are thin lines, so they are picked on screen rather than by
   * the hardware selector.
   */
  pickHole(px: number, py: number, tolerance = 6): string | null {
    if (!this.ready || this.disposed) return null;
    const view = this.grw.getApiSpecificRenderWindow();
    const renderer = this.grw.getRenderer();
    const rect = this.container.getBoundingClientRect();
    const [width] = view.getSize();
    if (!rect.width || !rect.height) return null;
    const scale = width / rect.width;
    const ve = this.store.doc.scene.verticalExaggeration;
    const eye = renderer.getActiveCamera().getPosition();
    const segments: ScreenSegment[] = [];
    for (const e of this.entries.values()) {
      if (!(e.view instanceof HoleLayer) || !e.view.visible) continue;
      const ends = e.view.ends;
      const shown = ends.map(([x, y, z]): Point2 => {
        // Display coordinates run up from the bottom-left, in device pixels.
        const d = view.worldToDisplay(x, y, z * ve, renderer);
        return [d[0] / scale, rect.height - d[1] / scale];
      });
      for (let k = 1; k < ends.length; k++) {
        const top = ends[k - 1];
        segments.push({ id: e.info.id, a: shown[k - 1], b: shown[k], depth: Math.hypot(top[0] - eye[0], top[1] - eye[1], top[2] * ve - eye[2]) });
      }
    }
    return nearestSegment(px, py, segments, tolerance);
  }

  /**
   * Moves the camera to frame `ids` (holes, or any layer with bounds), looking from where it looks
   * now. For holes, a little ground around them stays in view.
   */
  frameLayers(ids: readonly string[]): void {
    const ve = this.store.doc.scene.verticalExaggeration;
    const b = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
    const grow = (x: number, y: number, z: number): void => {
      b[0] = Math.min(b[0], x);
      b[1] = Math.max(b[1], x);
      b[2] = Math.min(b[2], y);
      b[3] = Math.max(b[3], y);
      b[4] = Math.min(b[4], z);
      b[5] = Math.max(b[5], z);
    };
    for (const id of ids) {
      const entry = this.entries.get(id);
      const view = entry?.view;
      if (view instanceof HoleLayer) for (const [x, y, z] of view.ends) grow(x, y, z * ve);
      else if (entry && view instanceof MeshLayer) {
        const mb = this.meshExtent(entry, view);
        if (!(mb[0] <= mb[1])) continue;
        grow(mb[0], mb[2], mb[4] * ve);
        grow(mb[1], mb[3], mb[5] * ve);
      } else if (view) {
        for (const a of view.actors) {
          const ab = a.getBounds();
          if (!(ab[0] <= ab[1])) continue;
          grow(ab[0], ab[2], ab[4]);
          grow(ab[1], ab[3], ab[5]);
        }
      }
    }
    if (!(b[0] <= b[1])) return;
    const camera = this.worldCamera();
    const center: Vec3 = [(b[0] + b[1]) / 2, (b[2] + b[3]) / 2, (b[4] + b[5]) / 2];
    // At least a mile of ground across, so one hole shows with its surroundings.
    const radius = Math.max(2640, Math.hypot(b[1] - b[0], b[3] - b[2], b[5] - b[4]) / 2) * 1.15;
    const dir = camera.position.map((p, k) => p - camera.focalPoint[k]) as Vec3;
    const len = Math.hypot(...dir) || 1;
    const distance = radius / Math.sin((camera.viewAngle * Math.PI) / 360);
    this.motion.jumpTo({
      ...camera,
      focalPoint: center,
      position: [center[0] + (dir[0] / len) * distance, center[1] + (dir[1] / len) * distance, center[2] + (dir[2] / len) * distance],
      parallelScale: radius,
    });
  }

  dispose(): void {
    this.disposed = true;
    this.selector?.delete();
    this.selector = null;
    this.viewport.dispose();
    this.detachNavigation?.();
    this.detachNavigation = null;
    this.navigator.dispose();
    if (this.cameraFrame !== null) cancelAnimationFrame(this.cameraFrame);
    this.cameraListeners.clear();
    if (this.frameRequest !== null) cancelAnimationFrame(this.frameRequest);
    this.frameListeners.clear();
    this.scaleBar?.dispose();
    this.measureLayer?.dispose();
    this.motion.stop();
    this.unsubscribeStore();
    this.resizeObserver.disconnect();
    for (const s of this.subscriptions) s.unsubscribe();
    this.subscriptions = [];
    for (const entry of this.entries.values()) {
      entry.remote?.controller.dispose();
      entry.remote?.outline.dispose();
      this.stopStream(entry);
      this.detail.forget(entry.info.id);
      entry.view?.dispose();
    }
    this.entries.clear();
    this.elevationLut?.delete();
    this.elevationLut = null;
    this.grw.delete();
    this.statusListeners.clear();
    this.interactionListeners.clear();
  }

  // The registry

  /** Adds an entry with no data yet; its document entry is the caller's business. */
  private register(info: LayerInfo): LayerEntry {
    const entry: LayerEntry = { info, view: null, data: 'none', error: '' };
    this.entries.set(info.id, entry);
    this.publishLayers();
    return entry;
  }

  /** Puts `view` in the scene for `entry`, replacing any old one, and applies the entry's settings. */
  private attachView(entry: LayerEntry, view: NonNullable<LayerEntry['view']>): void {
    this.removeView(entry);
    entry.view = view;
    view.setZScale(this.store.doc.scene.verticalExaggeration);
    const renderer = this.grw.getRenderer();
    for (const actor of view.actors) renderer.addActor(actor);
    const settings = this.store.doc.layers[entry.info.id];
    if (settings) this.applyLayer(entry.info.id, Object.keys(settings), this.store.doc);
  }

  private removeView(entry: LayerEntry): void {
    this.stopStream(entry);
    if (!entry.view) return;
    this.forgetFeatures(entry.info.id);
    const renderer = this.grw.getRenderer();
    for (const actor of entry.view.actors) renderer.removeActor(actor);
    entry.view.dispose();
    entry.view = null;
  }

  /** The one way data reaches a layer, whatever its origin. */
  private setLayerData(entry: LayerEntry, data: LayerData): void {
    if (data.kind !== entry.info.kind) throw new Error(`layer ${entry.info.id}: data is ${data.kind}, not ${entry.info.kind}`);
    if (!this.hasDomain() && entry.info.origin !== 'bundled' && entry.info.origin !== 'remote') this.frameOnData(entry, data);
    switch (data.kind) {
      case 'surface': {
        const { id, label, color } = entry.info;
        entry.surface = { id, label, color: color ?? '#9a9a9a', grid: data.grid, ...gridStats(data.grid) };
        this.attachView(entry, new SurfaceLayer(entry.surface));
        this.surfacesChanged();
        break;
      }
      case 'points': {
        if (!this.stacking) entry.stackBase = undefined;
        let view = entry.view;
        if (!(view instanceof PointCloudLayer)) {
          view = new PointCloudLayer(entry.info.id, entry.info.label);
          this.attachView(entry, view);
        }
        view.setData(data.points);
        entry.points = data.points;
        this.pointsTopChanged();
        break;
      }
      case 'lines': {
        if (data.coordinates === 'lonlat' && !this.transform) throw new Error('lines in lon/lat need the coordinate system');
        entry.lines = data.coordinates === 'lonlat' ? projectLines(data.lines, this.transform!) : data.lines;
        let view = entry.view;
        if (!(view instanceof LineLayer)) {
          const s = this.store.doc.layers[entry.info.id];
          view = new LineLayer(entry.info.id, this.sceneOrigin, s?.kind === 'lines' ? s : defaultLayerSettings('lines'));
          this.attachView(entry, view);
        }
        view.setLines(entry.lines);
        view.setDrapeTarget(this.drapeTargetFor(this.store.doc.layers[entry.info.id]));
        break;
      }
      case 'image': {
        if (!this.transform) throw new Error('images need the coordinate system');
        if ('tiles' in data) {
          // A new tile source starts a new view: its cache and plan belong to the old one.
          const view = new TiledImageLayer(entry.info.id, this.sceneOrigin, data.tiles, sceneToRasterCrs(this.rasterCrs(entry, data.tiles.crs), this.transform), {
            onChange: () => this.render(),
            onError: (message) => console.warn(`${entry.info.id}: ${message}`),
          });
          entry.image = { bands: data.tiles.bands, tiled: true, valueRange: data.tiles.valueRange };
          view.setDrapeTarget(this.drapeTargetFor(this.store.doc.layers[entry.info.id]));
          this.attachView(entry, view);
          view.setView(this.tileView(entry.info.id));
          break;
        }
        const toRaster = sceneToRasterCrs(this.rasterCrs(entry, data.raster.crs), this.transform);
        let view = entry.view;
        const fresh = !(view instanceof ImageLayer);
        if (!(view instanceof ImageLayer)) view = new ImageLayer(entry.info.id, this.sceneOrigin);
        try {
          view.setImage(data.raster, toRaster);
        } catch (err) {
          if (fresh) view.dispose();
          throw err;
        }
        entry.image = { bands: data.raster.bands.length, tiled: false, valueRange: data.raster.bands.length <= 2 ? rasterValueRange(data.raster) : null };
        entry.raster = { raster: data.raster, toRaster };
        view.setDrapeTarget(this.imageTargetFor(entry));
        if (fresh) this.attachView(entry, view);
        else this.applyColoring(entry);
        break;
      }
      case 'hole': {
        if (!this.transform) throw new Error('holes need the coordinate system');
        const { hole, set } = data;
        entry.hole = { hole, set };
        this.attachView(entry, new HoleLayer(entry.info.id, this.sceneOrigin, this.placeHole(entry), hole.depth));
        break;
      }
      case 'mesh': {
        entry.mesh = { features: data.features, table: data.table, columns: data.table ? data.table.columns.map(summarizeColumn) : [], unknownFilter: [] };
        let view = entry.view;
        if (!(view instanceof MeshLayer)) {
          const renderer = this.grw.getRenderer();
          view = new MeshLayer(entry.info.id, entry.info.label, {
            onActorsChanged: (added, removed) => {
              for (const a of removed) renderer.removeActor(a);
              for (const a of added) renderer.addActor(a);
            },
          });
          this.attachView(entry, view);
        }
        // Features replaced by new data are not the ones picked or fetched.
        this.forgetFeatures(entry.info.id);
        view.setFeatures(data.features);
        this.applyMeshFilter(entry);
        break;
      }
    }
    entry.data = 'ready';
    entry.error = '';
    this.colorScalesChanged();
    this.publishLayers();
    this.grw.getRenderer().resetCameraClippingRange();
    this.render();
  }

  private datasetSurfaces(): Surface[] {
    const out: Surface[] = [];
    for (const e of this.entries.values()) if (e.info.origin === 'dataset' && e.surface) out.push(e.surface);
    return out;
  }

  private hasDomain(): boolean {
    return this.dataDomain !== null || this.datasetSurfaces().length > 0;
  }

  /** The flat plane over the domain: the dataset's surfaces, or else its data. */
  private datasetFlat(minTop: number | null = null): DrapeTarget | null {
    const d = this.dataDomain;
    if (!d) return flatDrapeTarget(this.datasetSurfaces(), minTop);
    const grid = { nx: 2, ny: 2, xmin: d[0], ymin: d[2], dx: d[1] - d[0], dy: d[3] - d[2], values: new Float32Array(4) };
    return flatDrapeTarget([{ grid, zmax: d[5] }], minTop);
  }

  private surfaces(): Surface[] {
    const out: Surface[] = [];
    for (const e of this.entries.values()) if (e.surface) out.push(e.surface);
    return out;
  }

  /** The layers this viewer has, for documents: every registered one, and those that come later. */
  private documentTarget(): DocumentTarget {
    const layers: LayerTarget[] = [...this.entries.values()].map((e) => ({ id: e.info.id, kind: e.info.kind }));
    const known = new Set(layers.map((l) => l.id));
    for (const { info } of BUNDLED_LINES) {
      if (!known.has(info.id)) layers.push({ id: info.id, kind: 'lines' });
    }
    for (const s of this.sources) if (!known.has(s.id)) layers.push({ id: s.id, kind: s.kind });
    for (const l of layers) if (l.id in DEFAULT_LINES) l.defaults = DEFAULT_LINES[l.id as keyof typeof DEFAULT_LINES];
    for (const l of layers) {
      const defaults = this.entries.get(l.id)?.dataDefaults;
      if (defaults) l.defaults = { ...defaults };
    }
    // A dataset's images can be large: they start hidden and load when first shown.
    for (const l of layers) if (l.kind === 'image' && this.entries.get(l.id)?.info.origin === 'dataset') l.defaults = { visible: false };
    return { layers, remote: this.sources.map((s) => ({ id: s.id, defaultSettings: s.defaultSettings })) };
  }

  // Loading

  private async loadScene(): Promise<void> {
    const dataset = await loadDataset(this.baseUrl, this.fetchFn);
    if (this.disposed) return;
    for (const s of dataset.surfaces) {
      const entry = this.register({ id: s.id, label: s.label, kind: 'surface', origin: 'dataset', color: s.color });
      entry.surface = s;
      entry.data = 'ready';
    }
    for (const im of dataset.layout.images ?? []) {
      const entry = this.register({ id: im.id, label: im.label, kind: 'image', origin: 'dataset' });
      const url = `${this.baseUrl}${encodePath(im.file)}`;
      entry.load = async () => {
        // Range requests: a tiled image reads only its headers here, and tiles as views need them.
        const opened = await openGeoTiff(url, this.fetchFn).catch((err: unknown) => {
          throw new Error(`${im.file}: ${err instanceof Error ? err.message : String(err)}`);
        });
        return opened.kind === 'tiled' ? { kind: 'image', tiles: opened.tiles } : { kind: 'image', raster: opened.raster };
      };
    }
    /** Why some data gave no extent. */
    const problems: string[] = [];
    const holeSets = await Promise.all((dataset.layout.holes ?? []).map((hs) => this.loadHoleSet(dataset, hs, problems)));
    if (this.disposed) return;
    for (const d of dataset.layout.data ?? []) this.registerData(dataset.layout, d);
    const surfaces = dataset.surfaces;
    const empty = surfaces.length === 0 && !dataset.layout.data?.length && !dataset.layout.holes?.length;
    if (surfaces.length === 0) {
      // Placing holes and longitude and latitude needs the CRS, so here it comes before the domain.
      await this.loadCrs(dataset);
      // An empty scene is framed on the first data put in.
      if (!empty) this.dataDomain = await this.loadDomain(dataset, holeSets, problems);
      if (this.disposed) return;
    }
    const zmin = this.dataDomain?.[4] ?? (empty ? 0 : Math.min(...surfaces.map((e) => e.zmin)));
    const zmax = this.dataDomain?.[5] ?? (empty ? 1 : Math.max(...surfaces.map((e) => e.zmax)));

    const { doc, ignored } = documentFor(this.documentTarget(), this.initialView);
    this.store.replace(doc, LOAD);
    this.elevationLut = buildElevationLut(zmin, zmax, doc.scene.colormap);
    // Views go in after the document, so each takes its settings from it.
    this.ready = true;
    for (const s of surfaces) this.attachView(this.entries.get(s.id)!, new SurfaceLayer(s));
    const b = this.sceneBounds(1);
    if (!empty) this.sceneOrigin = [Math.round((b[0] + b[1]) / 2), Math.round((b[2] + b[3]) / 2), 0];
    this.flatTarget = this.datasetFlat();
    this.flatTargets.clear();

    this.update({
      phase: 'ready',
      ignoredIds: ignored,
      legend: { range: [zmin, zmax], gradient: cssGradient(this.elevationLut, zmin, zmax) },
      extent: empty ? null : domainExtent(b),
    });
    this.applyDiff(everything(this.store.doc), this.store.doc, LOAD);

    if (!this.dataDomain) await this.loadCrs(dataset);
    if (this.disposed) return;
    this.crsSettled = true;
    // Its arms are measured in the CRS's unit, now known, as is the measurement.
    this.applyScaleBar(this.store.doc);
    this.applyMeasurement(this.store.doc);
    this.createRemoteLayers();
    this.createBundledLines();
    for (const entry of this.entries.values()) {
      if (entry.load && this.store.doc.layers[entry.info.id]?.visible) void this.ensureData(entry);
    }
  }

  /**
   * Frames an empty scene on the first data put in: the domain, and with it the camera frame, the
   * default view, the scene origin and the flat plane. Data with no extent leaves the scene empty.
   */
  private frameOnData(entry: LayerEntry, data: LayerData): void {
    const holes: HoleReach[] = [];
    let bounds: Bounds | null = null;
    try {
      if (data.kind === 'hole') {
        // The whole set, which comes in a hole at a time.
        for (const hole of data.set.holes) {
          const path = this.holeStations(hole, this.holeSetCrs.get(data.set) ?? null);
          const collar = hole.elevation ?? 0;
          holes.push(holePolyline({ path }, 0, hole.depth).map(([x, y, down]): Vec3 => [x, y, collar - down]));
        }
      } else if (data.kind === 'lines' && data.coordinates === 'lonlat') {
        if (this.transform) bounds = layerBounds({ kind: 'lines', lines: projectLines(data.lines, this.transform), coordinates: 'scene' });
      } else {
        bounds = layerBounds(data);
      }
    } catch (err) {
      console.warn(`${entry.info.id}: no extent to frame the scene on:`, err);
      return;
    }
    const domain = dataDomain([{ bounds }], holes);
    if (!domain) return;
    this.dataDomain = domain;
    const b = this.sceneBounds(1);
    this.sceneOrigin = [Math.round((b[0] + b[1]) / 2), Math.round((b[2] + b[3]) / 2), 0];
    this.elevationLut = buildElevationLut(domain[4], domain[5], this.store.doc.scene.colormap);
    this.update({ extent: domainExtent(b) });
    this.surfacesChanged();
    this.colorScalesChanged();
    this.applyScaleBar(this.store.doc);
    this.applyMeasurement(this.store.doc);
    this.applyDefaultCamera();
    queueMicrotask(() => this.recordCamera());
  }

  /** The domain of a dataset with no grid surfaces, from its `data` entries and hole sets. */
  private async loadDomain(dataset: Dataset, holeSets: readonly (HoleSet | null)[], problems: string[]): Promise<Bounds> {
    const data = await Promise.all(
      (dataset.layout.data ?? []).map(async (d): Promise<DataExtent> => {
        const entry = this.entries.get(d.id);
        if (d.frame === false || !entry?.dataType?.extent || !entry.dataContext) return { frame: d.frame, bounds: null };
        try {
          return { bounds: await entry.dataType.extent(d.files, d.options ?? {}, entry.dataContext) };
        } catch (err) {
          console.warn(`${d.id}:`, err);
          problems.push(`${d.id}: ${err instanceof Error ? err.message : String(err)}`);
          return { bounds: null };
        }
      }),
    );
    const holes: HoleReach[] = [];
    for (const set of holeSets) {
      if (!set) continue;
      for (const hole of set.holes) {
        try {
          const path = this.holeStations(hole, this.holeSetCrs.get(set) ?? null);
          const collar = hole.elevation ?? 0;
          holes.push(holePolyline({ path }, 0, hole.depth).map(([x, y, down]): Vec3 => [x, y, collar - down]));
        } catch (err) {
          problems.push(err instanceof Error ? err.message : String(err));
        }
      }
    }
    const domain = dataDomain(data, holes);
    if (domain) return domain;
    if (this.current.datumWarning) problems.unshift(this.current.datumWarning);
    const why = problems.length ? ` (${problems.slice(0, 3).join('; ')})` : '';
    throw new Error(`nothing to frame the scene on: the dataset has no grid surfaces, and no data entry or hole set gives an extent${why}`);
  }

  /**
   * Reads a dataset's hole set (its tables are small) and registers each hole as a layer, so the
   * document has them from the start. Each is drawn once the CRS is known and it is shown.
   */
  private async loadHoleSet(dataset: Dataset, layout: HoleSetLayout, problems: string[]): Promise<HoleSet | null> {
    let set: HoleSet;
    try {
      const { tables, prjs } = await readHoleFiles(layout.files, (file) => this.fetchFn(`${this.baseUrl}${encodePath(file)}`));
      const schema = layout.schema
        ? (this.holeSchemas.find((s) => s.id === layout.schema) ?? null)
        : findHoleSchema(this.holeSchemas, tables.map(holeTableHeader));
      if (layout.schema && !schema) throw new Error(`no hole schema ${layout.schema}; is its plugin turned on?`);
      if (layout.crs === undefined && prjs.length > 1) throw new Error('its .prj files differ: give the set a crs');
      const own = layout.crs ?? prjs[0] ?? schema?.crs;
      const hasXy = tables.some((t) => {
        const roles = detectColumns(holeTableHeader(t), schema ?? undefined);
        return roles.x !== undefined && roles.y !== undefined;
      });
      const scene = own === undefined && hasXy ? await this.sceneHoleCrs(dataset) : null;
      const crs = own ?? scene;
      set = readHoleTables(tables, { unit: layout.unit, schema: schema ?? undefined, toLonLat: crs ? this.projector(crs) : undefined });
      this.holeSetCrs.set(set, own ?? (set.holes.some((h) => h.xy !== undefined) ? scene : null));
    } catch (err) {
      console.error(`hole set ${layout.id}:`, err);
      problems.push(`hole set ${layout.id}: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
    for (const w of set.warnings) console.warn(`hole set ${layout.id}: ${w}`);
    const group = { id: layout.id, label: layout.label };
    for (const hole of set.holes) {
      const entry = this.register({ id: `${layout.id}:${hole.id}`, label: hole.id, kind: 'hole', origin: 'dataset', group });
      entry.load = async () => ({ kind: 'hole', hole, set });
    }
    return set;
  }

  /**
   * The scene's CRS, for holes whose x and y are in it; null when it cannot be read. Its projector
   * is the scene transform's inverse, so such holes are placed exactly, datum grid included.
   */
  private async sceneHoleCrs(dataset: Dataset): Promise<string | null> {
    await this.loadCrs(dataset);
    if (!this.transform) return null;
    const crs = normalizeWkt(this.transform.definition.prjText);
    this.projectors.set(crs, this.transform.sceneToLonLatBatch);
    return crs;
  }

  private loadCrs(dataset: Dataset): Promise<void> {
    this.crsLoad ??= this.readCrs(dataset);
    return this.crsLoad;
  }

  /** A CRS that cannot be read leaves the surfaces usable, so it only warns. */
  private async readCrs(dataset: Dataset): Promise<void> {
    try {
      this.transform = await loadSceneTransform(dataset.layout, this.baseUrl, this.fetchFn);
      this.update({ datumWarning: this.transform.datumWarning ?? '' });
    } catch (err) {
      console.error(err);
      this.update({ datumWarning: `Coordinate system unavailable: ${err instanceof Error ? err.message : String(err)}` });
    }
  }

  /** Remote layers need the CRS, so there are none without it. Point layers start empty. */
  private createRemoteLayers(): void {
    if (!this.transform) return;
    const renderer = this.grw.getRenderer();
    const runtime: Record<string, RemoteRuntime> = {};
    for (const source of this.sources) {
      const entry = this.register({ id: source.id, label: source.label, kind: source.kind, origin: 'remote', attribution: source.attribution });
      const outline = new FetchOutlineLayer(source.id, this.sceneOrigin);
      outline.setZScale(this.store.doc.scene.verticalExaggeration);
      renderer.addActor(outline.actor);
      const controller = new RemoteLayerController<object>({
        source,
        getView: () => this.remoteView(),
        onChange: (state) => this.updateRemote(source.id, { state }),
        layer: { setData: (data) => this.setLayerData(entry, data) },
      });
      entry.remote = { controller, outline, source };
      if (source.kind === 'points') this.attachView(entry, new PointCloudLayer(source.id, source.label));
      runtime[source.id] = { state: controller.state, legend: null };
    }
    this.update({ remote: runtime });
    const doc = this.store.doc;
    for (const [id, d] of Object.entries(everything(doc).remote)) this.applyRemote(id, d, doc);
    // Kept fetches wait for the sources and the coordinate system.
    for (const id of Object.keys(doc.fetched)) this.applyFetched(id, doc);
    for (const id of Object.keys(doc.fetched)) this.applyLayer(id, Object.keys(doc.layers[id] ?? {}), doc);
    this.render();
  }

  /** Bundled lines need the CRS. Their JSON is large, so it loads the first time either is shown. */
  private createBundledLines(): void {
    const transform = this.transform;
    if (!transform) return;
    for (const { info, key } of BUNDLED_LINES) {
      const entry = this.register(info);
      entry.load = async () => {
        this.bundledLines ??= import('./boundaries/il-boundaries.json').then((m) => m.default as unknown as BoundaryData);
        const data = await this.bundledLines.catch((err: unknown) => {
          this.bundledLines = null;
          throw err;
        });
        entry.info = { ...entry.info, attribution: `${data.source}, ${data.vintage}` };
        return { kind: 'lines', lines: data[key], coordinates: 'lonlat' };
      };
    }
    this.publishDrapeTargets();
  }

  /**
   * Loads a layer's data the first time it is shown. Waits for the CRS, which placing lines and
   * images needs; {@link loadScene} then loads those already shown.
   */
  private async ensureData(entry: LayerEntry): Promise<void> {
    if (entry.data !== 'none' || !entry.load || !this.crsSettled) return;
    entry.data = 'loading';
    this.publishLayers();
    try {
      const data = await entry.load();
      if (this.disposed || this.entries.get(entry.info.id) !== entry) return;
      this.setLayerData(entry, data);
      this.syncStream(entry);
    } catch (err) {
      console.error(err);
      entry.data = 'error';
      entry.error = err instanceof Error ? err.message : String(err);
      this.publishLayers();
    }
  }

  // Applying the document

  private applyDiff(d: DocumentDiff, doc: ViewerDocument, origin: Origin): void {
    if (d.verticalExaggeration) this.applyVerticalExaggeration(doc.scene.verticalExaggeration);
    if (d.scaleBar) this.applyScaleBar(doc);
    if (d.measurement) this.applyMeasurement(doc);
    // Before the layers: a new kept fetch needs its entry for its settings to reach.
    for (const id of d.fetched) this.applyFetched(id, doc);
    let colors = d.colorMode || d.colormap || d.surfacesShareScale;
    for (const [id, fields] of Object.entries(d.layers)) {
      const kind = this.entries.get(id)?.info.kind;
      if (kind === 'surface' || kind === 'points') colors = true;
      this.applyLayer(id, fields, doc);
    }
    if (d.colormap && this.elevationLut) applyColormap(this.elevationLut, doc.scene.colormap);
    for (const [id, r] of Object.entries(d.remote)) this.applyRemote(id, r, doc);
    if (colors) this.colorScalesChanged();
    if (d.camera && origin !== ENGINE) this.applyDocumentCamera(doc.camera, origin);
    if (d.selectedLayers) {
      const selected = new Set(doc.selectedLayers);
      for (const e of this.entries.values()) if (e.view instanceof HoleLayer) e.view.setSelected(selected.has(e.info.id));
    }
    this.render();
  }

  /** Applies a layer's settings to its view: the one place each kind's settings take effect. */
  private applyLayer(id: string, fields: string[], doc: ViewerDocument): void {
    const entry = this.entries.get(id);
    const s: LayerSettings | undefined = doc.layers[id];
    if (!entry || !s || s.kind !== entry.info.kind) return;
    const has = (f: string): boolean => fields.includes(f);
    const view = entry.view;
    switch (s.kind) {
      case 'surface':
        if (!(view instanceof SurfaceLayer)) return;
        if (has('visible')) view.setVisible(s.visible);
        if (has('opacity')) view.setOpacity(s.opacity);
        return;
      case 'points':
        if (has('visible') && s.visible) void this.ensureData(entry);
        if (has('visible')) {
          entry.remote?.controller.setActive(s.visible);
          if (view) view.setVisible(s.visible);
          this.pointsTopChanged();
          this.grw.getRenderer().resetCameraClippingRange();
        }
        if (!(view instanceof PointCloudLayer)) return;
        if (has('pointSize')) view.setPointSize(s.pointSize);
        if (has('opacity')) view.setOpacity(s.opacity);
        if (has('colorBy') || has('range')) view.setColorBy(s.colorBy, s.range);
        if (has('colormap')) view.setColormap(s.colormap);
        if (has('colormap') || has('colorBy') || has('range')) this.updatePointsLegend(entry);
        return;
      case 'lines':
        if (has('visible') && s.visible) void this.ensureData(entry);
        if (!(view instanceof LineLayer)) return;
        if (has('color') || has('width')) view.setStyle({ color: s.color, width: s.width });
        if (has('visible')) view.setVisible(s.visible);
        if (has('drapeTarget') || has('elevation')) view.setDrapeTarget(this.drapeTargetFor(s));
        return;
      case 'image':
        if (has('visible') && s.visible) void this.ensureData(entry);
        if (!(view instanceof ImageLayer || view instanceof TiledImageLayer)) return;
        if (has('visible')) view.setVisible(s.visible);
        if ((has('visible') || has('drapeTarget') || has('elevation')) && view instanceof TiledImageLayer) view.setView(this.tileView(entry.info.id));
        if (has('opacity')) view.setOpacity(s.opacity);
        if (has('drapeTarget') || has('elevation') || has('height')) view.setDrapeTarget(view instanceof ImageLayer ? this.imageTargetFor(entry) : this.drapeTargetFor(s));
        if (has('colormap') || has('range')) this.applyColoring(entry);
        return;
      case 'hole':
        if (has('visible') && s.visible) void this.ensureData(entry);
        if (!(view instanceof HoleLayer) || !entry.hole) return;
        if (has('visible')) view.setVisible(s.visible);
        if (has('width')) view.setWidth(s.width);
        if (has('property') || has('colormap') || has('range')) view.setColoring(this.holeColoring(entry.hole, s));
        if (has('crs')) {
          try {
            view.setPath(this.placeHole(entry));
            entry.error = '';
          } catch (err) {
            entry.error = err instanceof Error ? err.message : String(err);
          }
          this.demCollars.delete(entry.hole!.set);
          if (s.collar === 'dem') this.applyCollar(entry, view, s.collar);
          this.publishLayers();
        }
        if (has('collar')) this.applyCollar(entry, view, s.collar);
        if (has('kind')) view.setSelected(doc.selectedLayers.includes(id));
        return;
      case 'mesh':
        if (has('visible') && s.visible) void this.ensureData(entry);
        if (!(view instanceof MeshLayer)) return;
        if (has('visible')) {
          view.setVisible(s.visible);
          if (!s.visible) {
            this.detail.cancel(id);
            if (this.picked?.layer === id) this.selectFeature(null);
          }
          this.syncStream(entry);
          this.grw.getRenderer().resetCameraClippingRange();
        }
        if (has('opacity')) view.setOpacity(s.opacity);
        if (has('filter')) this.applyMeshFilter(entry);
        else if (['color', 'colorMode', 'property', 'colormap', 'range'].some(has)) this.applyMeshColoring(entry);
        return;
    }
  }

  /** What a hole shows: its set's first property unless one is chosen, on the set's shared scale. */
  private holeColoring({ hole, set }: { hole: Hole; set: HoleSet }, s: HoleSettings): HoleColoring {
    const name = s.property ?? set.properties[0]?.name;
    const info = set.properties.find((p) => p.name === name);
    const values = name === undefined ? undefined : hole.values[name];
    if (!info || !values) return { kind: 'none' };
    const summary = propertySummary(set, info.name);
    if (info.type === 'number') {
      return { kind: 'number', values, samples: info.shape === 'samples', colormap: s.colormap, range: s.range ?? summary.range ?? [0, 1] };
    }
    let bySet = this.categoryColors.get(set);
    if (!bySet) this.categoryColors.set(set, (bySet = new Map()));
    let colors = bySet.get(info.name);
    if (!colors) bySet.set(info.name, (colors = categoryColors(summary.categories)));
    return { kind: 'category', values, colors };
  }

  /**
   * Ground elevations at a set's collars, feet, from the DEM: one batch of requests per set, kept.
   * NaN where the DEM has no value. Rejects without the coordinate system.
   */
  demGround(set: HoleSet): Promise<Map<Hole, number>> {
    let ground = this.demCollars.get(set);
    if (ground) return ground;
    const transform = this.transform;
    if (!transform) return Promise.reject(new Error('the DEM needs the coordinate system'));
    const xs = new Float64Array(set.holes.length);
    const ys = new Float64Array(set.holes.length);
    set.holes.forEach((h, k) => {
      const [sx, sy] = transform.lonLatToScene(h.lon, h.lat);
      [xs[k], ys[k]] = transform.fromScene(sx, sy);
    });
    ground = demElevations(xs, ys, (url, init) => fetch(url, init)).then((z) => new Map(set.holes.map((h, k) => [h, z[k]])));
    // A failed request is tried again the next time.
    ground.catch(() => this.demCollars.delete(set));
    this.demCollars.set(set, ground);
    return ground;
  }

  private projector(crs: string): (x: Float64Array, y: Float64Array) => void {
    let p = this.projectors.get(crs);
    if (!p) {
      p = lonLatProjector(crs);
      this.projectors.set(crs, p);
    }
    return p;
  }

  /**
   * Where a hole is in the scene. A hole read from projected x and y is placed in its own
   * coordinate system when it has one, otherwise its set's; its lon and lat follow, so the logs and
   * the DEM see the same place. Throws when the hole cannot be placed.
   */
  private placeHole(entry: LayerEntry): HoleStation[] {
    const { hole, set } = entry.hole!;
    const s = this.store.doc.layers[entry.info.id];
    return this.holeStations(hole, (s?.kind === 'hole' ? s.crs : null) ?? this.holeSetCrs.get(set) ?? null);
  }

  /** A hole's path in the scene ({@link holeScenePath}), its x and y read in `crs` when it has them. */
  private holeStations(hole: Hole, crs: string | null): HoleStation[] {
    if (!this.transform) throw new Error('holes need the coordinate system');
    if (hole.xy) {
      if (!crs) throw new Error(`hole ${hole.id} has x and y but no coordinate system: give it one`);
      const xs = Float64Array.of(hole.xy[0]);
      const ys = Float64Array.of(hole.xy[1]);
      this.projector(crs)(xs, ys);
      hole.lon = xs[0];
      hole.lat = ys[0];
    }
    const [x, y] = this.transform.lonLatToScene(hole.lon, hole.lat);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`hole ${hole.id} is outside the coordinate system`);
    const path = holeScenePath(hole, [x, y], crs, this.transform, (c) => this.projector(c));
    this.placedCrs.set(hole, crs);
    return path;
  }

  /** The collar from the hole's tables, or the DEM's ground there; 0 ft when neither has it. */
  private applyCollar(entry: LayerEntry, view: HoleLayer, source: CollarSource): void {
    const { hole, set } = entry.hole!;
    const fallback = hole.elevation ?? 0;
    if (source === 'file') {
      view.setCollar(fallback);
      return;
    }
    const ground = this.demGround(set);
    ground.then(
      (z) => {
        const s = this.store.doc.layers[entry.info.id];
        if (entry.view !== view || s?.kind !== 'hole' || s.collar !== 'dem') return;
        const v = z.get(hole);
        view.setCollar(v !== undefined && Number.isFinite(v) ? v : fallback);
        this.render();
      },
      (err: unknown) => {
        entry.error = `DEM collar: ${err instanceof Error ? err.message : String(err)}`;
        this.publishLayers();
      },
    );
  }

  private applyVerticalExaggeration(ve: number): void {
    this.scaleBar?.setZScale(ve);
    this.measureLayer?.setZScale(ve);
    for (const entry of this.entries.values()) {
      entry.view?.setZScale(ve);
      entry.remote?.outline.setZScale(ve);
    }
    this.grw.getRenderer().resetCameraClippingRange();
    this.viewChanged();
    // The camera stays put in the scene, which moves it in the domain frame.
    if (this.ready) queueMicrotask(() => this.recordCamera());
  }

  private applyDocumentCamera(camera: CameraState | null, origin: Origin): void {
    if (!camera) {
      this.motion.stop();
      this.applyDefaultCamera();
      queueMicrotask(() => this.recordCamera());
      return;
    }
    const world = fromDomainFrame(camera, this.frame());
    if (origin === LOAD) {
      this.motion.stop();
      this.setWorldCamera(world);
      this.viewChanged();
    } else {
      this.motion.jumpTo(world);
    }
  }

  private applyRemote(id: string, d: DocumentDiff['remote'][string], doc: ViewerDocument): void {
    const remote = this.entries.get(id)?.remote;
    const r = doc.remote[id];
    if (!remote || !r) return;
    if (d.fields.includes('outline')) {
      remote.outline.setVisible(r.outline);
      if (r.outline) this.updateOutlines();
    }
    const { controller } = remote;
    const coerced: [string, unknown][] = [];
    for (const key of d.settings) {
      if (!(key in r.settings)) continue;
      controller.setSetting(key, r.settings[key]);
      const applied = (controller.state.settings as Record<string, unknown>)[key];
      if (applied !== r.settings[key]) coerced.push([key, applied]);
    }
    // The controller clamps out-of-range values; the document follows so every view agrees.
    if (coerced.length) {
      queueMicrotask(() =>
        this.store.apply(
          coerced.map(([key, value]) => ({ path: ['remote', id, 'settings', key], value })),
          ENGINE,
        ),
      );
    }
  }

  // Draping

  /** Surfaces lines can drape on: the flat plane over the data, then every surface layer. */
  private drapeTargets(): DrapeTarget[] {
    const surfaces = this.surfaces();
    return this.flatTarget ? [this.flatTarget, ...surfaces] : surfaces;
  }

  /**
   * An image's CRS, where one put in at run time without any (an array from Python, say) is taken
   * to be in the scene's own. A file without one is still refused: there it is more likely missing.
   */
  private rasterCrs(entry: LayerEntry, crs: RasterCrs): RasterCrs {
    const none = crs.epsg === undefined && !crs.wkt;
    return none && entry.info.origin === 'put' && this.transform ? { wkt: this.transform.definition.prjText } : crs;
  }

  /** Colours an image drawn by value: its colormap over its range, or the image's own range. */
  private applyColoring(entry: LayerEntry): void {
    const view = entry.view;
    const s = this.store.doc.layers[entry.info.id];
    if (!(view instanceof ImageLayer || view instanceof TiledImageLayer) || !view.byValue || s?.kind !== 'image') return;
    view.setColoring(s.colormap, s.range ?? entry.image?.valueRange ?? [0, 255]);
    this.render();
  }

  private drapeTargetFor(s: LayerSettings | undefined): DrapeTarget | null {
    const targets = this.drapeTargets();
    const id = s?.kind === 'lines' || s?.kind === 'image' ? s.drapeTarget : null;
    const surface = id === null || id === FLAT_TARGET_ID ? undefined : targets.find((t) => t.id === id);
    if (surface) return surface;
    const elevation = s?.kind === 'lines' || s?.kind === 'image' ? s.elevation : null;
    return elevation === null ? (this.flatTarget ?? targets[0] ?? null) : this.flatAt(elevation);
  }

  /**
   * Where an image is drawn: its own height field when it has a height setting and one band (over
   * the data's extent, as the flat plane covers), else its drape target. The field is kept while
   * the settings and the extent stay the same, so the layer keeps its mesh.
   */
  private imageTargetFor(entry: LayerEntry): DrapeTarget | null {
    const s = this.store.doc.layers[entry.info.id];
    const flat = this.flatTarget;
    if (s?.kind !== 'image' || !s.height || !entry.raster || entry.raster.raster.bands.length > 2 || !flat) return this.drapeTargetFor(s);
    const { xmin, ymin, nx, ny, dx, dy } = flat.grid;
    const extent = { xmin, ymin, xmax: xmin + (nx - 1) * dx, ymax: ymin + (ny - 1) * dy };
    const key = JSON.stringify([s.height.scale, s.height.offset, extent]);
    if (entry.raster.heights?.key !== key) {
      const grid = rasterHeightField(entry.raster.raster, entry.raster.toRaster, extent, s.height);
      entry.raster.heights = { key, target: grid && { id: `height:${entry.info.id}`, label: `${entry.info.label}, by value`, grid } };
    }
    return entry.raster.heights.target ?? this.drapeTargetFor(s);
  }

  /** The flat plane at `elevation` feet; the same object for the same height, so layers keep their meshes. */
  private flatAt(elevation: number): DrapeTarget | null {
    const flat = this.flatTarget;
    if (!flat) return null;
    let target = this.flatTargets.get(elevation);
    if (!target) {
      target = { ...flat, label: `Flat, ${elevation} ft`, grid: { ...flat.grid, values: new Float32Array(4).fill(elevation) } };
      this.flatTargets.set(elevation, target);
    }
    return target;
  }

  /** Surfaces were added, replaced or removed: the flat plane, the target list and the lines follow. */
  private surfacesChanged(): void {
    this.flatTarget = this.datasetFlat(this.pointsTop);
    this.flatTargets.clear();
    this.publishDrapeTargets();
    this.redrape();
  }

  /** Lines and images follow their targets. */
  private redrape(): void {
    const doc = this.store.doc;
    for (const entry of this.entries.values()) {
      if (entry.view instanceof ImageLayer) entry.view.setDrapeTarget(this.imageTargetFor(entry));
      else if (entry.view instanceof LineLayer || entry.view instanceof TiledImageLayer) entry.view.setDrapeTarget(this.drapeTargetFor(doc.layers[entry.info.id]));
    }
  }

  /** The flat drape plane stays above the shown point layers, apart from their stray spikes. */
  private pointsTopChanged(): void {
    const doc = this.store.doc;
    const tops: number[] = [];
    for (const entry of this.entries.values()) {
      const view = entry.view;
      if (view instanceof PointCloudLayer && doc.layers[entry.info.id]?.visible && view.elevationRange && view.top !== null) tops.push(view.top);
    }
    const top = tops.length > 0 ? Math.max(...tops) : null;
    if (top === this.pointsTop) return;
    this.pointsTop = top;
    if (this.hasDomain()) this.surfacesChanged();
  }

  // Colors

  /** zmin to zmax of `surfaces`, or null if there are none. */
  private static range(surfaces: Surface[]): Range | null {
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of surfaces) {
      lo = Math.min(lo, s.zmin);
      hi = Math.max(hi, s.zmax);
    }
    return lo <= hi ? [lo, hi] : null;
  }

  /** Applies the shared or own color range to the surfaces and every point layer, and updates the legends. */
  private colorScalesChanged(): void {
    const doc = this.store.doc;
    const surfaces = this.surfaces();
    const shown = doc.scene.colorMode === 'elevation' ? SceneEngine.range(surfaces.filter((s) => doc.layers[s.id]?.visible)) : null;
    const points = [...this.entries.values()].filter((e): e is LayerEntry & { view: PointCloudLayer } => e.view instanceof PointCloudLayer);
    const members: ScaleMember[] = [
      { own: SceneEngine.range(surfaces), contributes: doc.scene.surfacesShareScale ? shown : null },
      // A layer colored by a channel keeps to that channel's scale.
      ...points.map(({ info, view }) => ({
        own: view.coloredBy ? null : (view.elevationRange ?? null),
        contributes: doc.layers[info.id]?.visible && !view.coloredBy ? (view.elevationRange ?? null) : null,
      })),
    ];
    const [surfaceRange, ...pointRanges] = colorRanges(members, true);
    const legendRange = surfaceRange ?? (this.dataDomain && ([this.dataDomain[4], this.dataDomain[5]] as const));
    if (legendRange) {
      const [lo, hi] = legendRange;
      this.elevationLut ??= buildElevationLut(lo, hi, doc.scene.colormap);
      // A zero-width mapping range cannot be sampled.
      applyElevationRange(this.elevationLut, lo, hi > lo ? hi : lo + 1);
      this.update({ legend: { range: [lo, hi], gradient: cssGradient(this.elevationLut, lo, hi) } });
    }
    const lut = doc.scene.colorMode === 'elevation' ? this.elevationLut : null;
    for (const entry of this.entries.values()) if (entry.view instanceof SurfaceLayer) entry.view.setElevationColoring(lut);
    for (const [i, entry] of points.entries()) {
      const range = pointRanges[i];
      entry.view.setColorRange(range && range !== entry.view.elevationRange ? range : null);
      this.updatePointsLegend(entry);
    }
  }

  /** Hides what a mesh layer's filter rejects, including features still to arrive. */
  private applyMeshFilter(entry: LayerEntry): void {
    const s = this.store.doc.layers[entry.info.id];
    const view = entry.view;
    if (!(view instanceof MeshLayer) || !entry.mesh || s?.kind !== 'mesh') return;
    const { keeps, unknown } = meshFilter(s.filter, entry.mesh.table);
    entry.mesh.unknownFilter = unknown;
    view.setFilter(keeps);
    this.detail.cancel(entry.info.id, keeps);
    if (this.picked?.layer === entry.info.id && !keeps(this.picked.row)) this.selectFeature(null);
    this.applyMeshColoring(entry);
  }

  /** Highlights a mesh layer's feature (by table row) as the picked one; null for none. */
  selectFeature(target: { layer: string; row: number } | null): void {
    const old = this.picked && this.entries.get(this.picked.layer)?.view;
    if (old instanceof MeshLayer) old.setHighlight(null);
    const view = target && this.entries.get(target.layer)?.view;
    this.picked = null;
    if (target && view instanceof MeshLayer && view.rows.includes(target.row) && view.isShown(target.row)) {
      view.setHighlight(target.row);
      this.picked = { layer: target.layer, row: target.row };
    }
    this.publishPicked();
    this.render();
  }

  /** The table row of a mesh layer's feature, by column name. */
  featureRecord(id: string, row: number): Record<string, number | string | null> | null {
    const table = this.entries.get(id)?.mesh?.table;
    return table && Number.isInteger(row) && row >= 0 && row < table.rows ? rowRecord(table, row) : null;
  }

  /** Draws a shown feature of a simplified layer as published, once it has been fetched. */
  async showFullDetail(id: string, row: number): Promise<void> {
    const entry = this.entries.get(id);
    const view = entry?.view;
    const opened = entry?.opened;
    if (!opened?.fullDetail || !(view instanceof MeshLayer) || !view.rows.includes(row) || !view.isShown(row)) return;
    if (!this.store.doc.layers[id]?.visible) return;
    await this.detail.request(id, row, {
      load: (signal) => opened.fullDetail!(row, signal),
      show: (mesh) => view.setDetail(row, mesh),
      hide: () => view.setDetail(row, null),
    });
  }

  showSimplified(id: string, row: number): void {
    this.detail.simplify(id, row);
  }

  private forgetFeatures(id: string): void {
    this.detail.forget(id);
    if (this.picked?.layer === id) this.selectFeature(null);
  }

  private detailChanged(id: string): void {
    const entry = this.entries.get(id);
    if (this.disposed || !entry) return;
    this.applyMeshColoring(entry);
    this.publishPicked();
    this.grw.getRenderer().resetCameraClippingRange();
    this.render();
  }

  private publishPicked(): void {
    const p = this.picked;
    this.update({
      picked: p && {
        ...p,
        detail: this.entries.get(p.layer)?.opened?.fullDetail ? this.detail.state(p.layer, p.row) : 'unavailable',
        error: this.detail.error(p.layer, p.row),
      },
    });
  }

  /** Colors a mesh layer's features by its settings, and publishes what the colors mean. */
  private applyMeshColoring(entry: LayerEntry): void {
    const s = this.store.doc.layers[entry.info.id];
    if (!(entry.view instanceof MeshLayer) || !entry.mesh || s?.kind !== 'mesh') return;
    const view = entry.view;
    const b = this.meshExtent(entry, view);
    const zRange: [number, number] | null = b[4] <= b[5] ? [b[4], b[5]] : null;
    const coloring = meshColoring(s, entry.mesh.table, zRange);
    view.setColoring(coloring);
    const range = view.colorRange;
    entry.meshStatus = {
      features: entry.mesh.features.length,
      triangles: view.triangles,
      columns: entry.mesh.columns,
      zRange,
      legend: range && { range, gradient: cssGradient(view.lut, ...range) },
      categories: coloring.kind === 'category' ? [...coloring.colors].map(([name, color]) => ({ name, color })) : null,
      shown: view.shownCount,
      unknownFilter: entry.mesh.unknownFilter,
    };
    this.publishLayers();
  }

  /** A mesh layer's bounds, taking in what is still to arrive. */
  private meshExtent(entry: LayerEntry, view: MeshLayer): Bounds {
    const expected = entry.stream?.complete ? null : entry.opened?.bounds;
    return expected ? unionBounds([view.dataBounds, expected]) : view.dataBounds;
  }

  /** Reads a shown layer's remaining features, and stops reading those of a hidden one. */
  private syncStream(entry: LayerEntry): void {
    const opened = entry.opened;
    if (!opened?.stream || entry.data !== 'ready' || !(entry.view instanceof MeshLayer)) return;
    const s = this.store.doc.layers[entry.info.id];
    if (!s?.visible) {
      if (!entry.stream?.job) return;
      this.stopStream(entry);
      this.refreshStream(entry);
      return;
    }
    const stream = (entry.stream ??= { job: null, complete: false, done: 0, total: opened.table.rows, warnings: [] });
    if (stream.job || stream.complete) return;
    const view = entry.view;
    const job = new AbortController();
    stream.job = job;
    entry.error = '';
    const live = (): boolean => !job.signal.aborted && !this.disposed;
    const later = (): void => {
      stream.refresh ??= setTimeout(() => this.refreshStream(entry), STREAM_REFRESH_MS);
    };
    const sink: StreamSink = {
      feature: (feature) => {
        if (!live()) return;
        view.setFeature(feature);
        later();
      },
      progress: (done, total) => {
        if (!live()) return;
        Object.assign(stream, { done, total });
        later();
      },
      warn: (message) => {
        if (!live()) return;
        console.warn(`${entry.info.id}: ${message}`);
        stream.warnings = [...stream.warnings, message];
        later();
      },
    };
    const end = (error?: unknown): void => {
      if (stream.job !== job || !live()) return;
      stream.job = null;
      if (error === undefined) stream.complete = true;
      else {
        console.error(error);
        entry.error = error instanceof Error ? error.message : String(error);
      }
      this.refreshStream(entry);
    };
    this.publishLayers();
    opened.stream(sink, job.signal).then(() => end(), end);
  }

  private stopStream(entry: LayerEntry): void {
    const stream = entry.stream;
    if (!stream) return;
    stream.job?.abort();
    stream.job = null;
    clearTimeout(stream.refresh);
    stream.refresh = undefined;
  }

  /** Draws and publishes what has arrived. */
  private refreshStream(entry: LayerEntry): void {
    if (entry.stream) {
      clearTimeout(entry.stream.refresh);
      entry.stream.refresh = undefined;
    }
    this.applyMeshColoring(entry);
    this.grw.getRenderer().resetCameraClippingRange();
    this.render();
  }

  private updatePointsLegend(entry: LayerEntry): void {
    if (!(entry.view instanceof PointCloudLayer)) return;
    const range = entry.view.colorRange;
    const legend = range && { range, gradient: cssGradient(entry.view.lut, ...range) };
    if (entry.remote) this.updateRemote(entry.info.id, { legend });
    const channels = entry.points?.channels;
    if (!channels?.length) {
      if (entry.pointsStatus) {
        entry.pointsStatus = undefined;
        this.publishLayers();
      }
      return;
    }
    if (entry.channelSummaries?.of !== channels) entry.channelSummaries = { of: channels, summaries: channels.map(summarizeColumn) };
    const next: PointsStatus = { channels: entry.channelSummaries.summaries, coloredBy: entry.view.coloredBy?.name ?? null, legend };
    const was = entry.pointsStatus;
    if (was && was.channels === next.channels && was.coloredBy === next.coloredBy && JSON.stringify(was.legend) === JSON.stringify(next.legend)) return;
    entry.pointsStatus = next;
    this.publishLayers();
  }

  /** Registers a layout `data` entry, read by its data type the first time it is shown. */
  private registerData(layout: DatasetLayout, d: DataLayout): void {
    const type = this.dataTypes.find((t) => t.id === d.type);
    const entry = this.register({ id: d.id, label: d.label, kind: type?.kind ?? 'points', origin: 'dataset' });
    if (!type) {
      entry.data = 'error';
      entry.error = `no data type ${JSON.stringify(d.type)}: is its plugin enabled?`;
      return;
    }
    entry.dataType = type;
    const options = d.options ?? {};
    entry.dataDefaults = entryDefaults(type, d, layout.data ?? []);
    const transform = (): SceneTransform | null => this.transform;
    let sceneCrs: Promise<string> | undefined;
    const context: DataReadContext = {
      scope: this.readScope,
      read: (path, init) => this.fetchFn(`${this.baseUrl}${encodePath(path)}`, init),
      sceneCrs: () => (sceneCrs ??= loadSceneCrs(layout, this.baseUrl, this.fetchFn)),
      get transform() {
        return transform();
      },
    };
    entry.dataContext = context;
    type.prepare?.(d.files, options, context);
    entry.load = async () => {
      const opened = await type.open(d.files, d.options ?? {}, context);
      for (const w of opened.warnings) console.warn(`${d.id}: ${w}`);
      if (opened.data.kind !== type.kind) throw new Error(`data type ${type.id} gave ${opened.data.kind} data, not ${type.kind}`);
      entry.opened = opened;
      return opened.data;
    };
  }

  /**
   * The point of a shown point layer nearest the pixel (`px`, `py`), within `tolerance` pixels;
   * points are small, so a click rarely lands on one exactly.
   */
  async pickPoint(px: number, py: number, tolerance = 6): Promise<{ layer: string; index: number; x: number; y: number; z: number } | null> {
    if (!this.ready || this.disposed) return null;
    const view = this.grw.getApiSpecificRenderWindow();
    const renderer = this.grw.getRenderer();
    const rect = this.container.getBoundingClientRect();
    const [width, height] = view.getSize();
    if (!rect.width || !rect.height) return null;
    const scale = width / rect.width;
    const x = Math.round(px * scale);
    const y = Math.round((1 - py / rect.height) * height);
    const t = Math.max(1, Math.round(tolerance * scale));
    if (!this.selector) {
      this.selector = vtkOpenGLHardwareSelector.newInstance();
      this.selector.attach(view as vtkOpenGLRenderWindow, renderer);
      this.selector.setFieldAssociation(FieldAssociations.FIELD_ASSOCIATION_CELLS);
    }
    const nodes = await this.selector.selectAsync(renderer, x - t, y - t, x + t, y + t);
    if (this.disposed) return null;
    const ve = this.store.doc.scene.verticalExaggeration;
    let best: { layer: string; index: number; x: number; y: number; z: number } | null = null;
    let bestD = Infinity;
    for (const node of nodes ?? []) {
      const { prop, attributeID: index } = node.getProperties();
      if (index === undefined) continue;
      const entry = [...this.entries.values()].find((e) => e.view instanceof PointCloudLayer && e.view.actors.includes(prop as vtkActor));
      const p = entry && (entry.view as PointCloudLayer).pointAt(index);
      if (!entry || !p) continue;
      const [dx, dy] = view.worldToDisplay(p[0], p[1], p[2] * ve, renderer);
      const d = (dx - x) ** 2 + (dy - y) ** 2;
      if (d < bestD) [best, bestD] = [{ layer: entry.info.id, index, x: p[0], y: p[1], z: p[2] }, d];
    }
    return best;
  }

  /** What is known of a point layer's point: its table row for a `data` layer, else x, y, z and its channels. */
  pointRecord(id: string, index: number): Record<string, number | string | null> | null {
    const fromTable = this.dataRecord(id, index);
    if (fromTable) return fromTable;
    const points = this.entries.get(id)?.points;
    if (!points || !Number.isInteger(index) || index < 0 || index >= points.elevations.length) return null;
    const record: Record<string, number | string | null> = {
      x: points.positions[3 * index] + points.origin[0],
      y: points.positions[3 * index + 1] + points.origin[1],
      z: points.elevations[index],
    };
    for (const c of points.channels ?? []) record[c.name in record ? `${c.name}_channel` : c.name] = cellValue(c, index);
    return record;
  }

  /** The table a `data` layer was read from (every row, including any not drawn); null until it loads. */
  dataTable(id: string): ColumnTable | null {
    const entry = this.entries.get(id);
    // A stack's result has rows of its own: the points' table stands for it.
    return entry?.stackBase ? null : (entry?.opened?.table ?? null);
  }

  /** The table row of a `data` layer's drawn item (a point's index, as {@link pick} gives it). */
  dataRecord(id: string, index: number): Record<string, number | string | null> | null {
    const entry = this.entries.get(id);
    return entry?.opened && !entry.stackBase ? itemRecord(entry.opened, index) : null;
  }

  /** 1 for each drawn item of a `data` layer that `selection` covers; null until it loads. */
  dataMask(id: string, selection: Selection): Uint8Array | null {
    const entry = this.entries.get(id);
    return entry?.stackBase ? null : (entry?.opened?.mask(selection) ?? null);
  }

  // View

  private render(): void {
    if (this.disposed) return;
    this.grw.getRenderWindow().render();
    this.frameChanged();
  }

  private applyScaleBar(doc: ViewerDocument): void {
    const { visible, at } = doc.scene.scaleBar;
    if (!this.scaleBar) {
      if (!visible) return;
      this.scaleBar = new ScaleBarLayer();
      this.scaleBar.setZScale(doc.scene.verticalExaggeration);
      for (const actor of this.scaleBar.actors) this.grw.getRenderer().addActor(actor);
    }
    this.scaleBar.setVisible(visible && this.hasDomain());
    if (!this.ready || !this.hasDomain()) return;
    this.scaleBar.setSpec(scaleBarSpec(this.sceneBounds(1), at, this.horizontalUnit()));
    this.grw.getRenderer().resetCameraClippingRange();
  }

  /**
   * The scale bar's labels where they are on screen (CSS pixels from the viewport's top-left), those
   * behind the camera or off screen left out and the post's thinned so none crowd; empty when hidden.
   */
  scaleBarScreenLabels(): PlacedLabel[] {
    const spec = this.scaleBar?.current;
    if (!spec || !this.scaleBar?.visible) return [];
    return thinLabels(this.toScreen(scaleBarLabels(spec)), 16);
  }

  /** The scale bar's labels and each measured segment's length at its middle, on screen. */
  sceneLabels(): PlacedLabel[] {
    const labels = this.scaleBarScreenLabels();
    const points = this.current.measure.points;
    if (points.length < 2) return labels;
    const unit = this.horizontalUnit();
    const segments = points.slice(1).map((b, k) => {
      const a = points[k];
      return { at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2] as Vec3, text: segmentLength(a, b, unit), kind: 'measure' as const };
    });
    // Short segments seen from afar would pile their labels up: keep those with room.
    const kept: PlacedLabel[] = [];
    for (const l of this.toScreen(segments)) if (kept.every((m) => Math.hypot(m.x - l.x, m.y - l.y) >= 40)) kept.push(l);
    return [...labels, ...kept];
  }

  /**
   * The measured path's points on screen (CSS pixels), for a line drawn over the scene, since the
   * one in it can be hidden behind what lies between them; null with fewer than two points or any
   * behind the camera.
   */
  measureScreenPath(): [number, number][] | null {
    const points = this.current.measure.points;
    if (points.length < 2) return null;
    const placed = this.toScreen(points.map((at) => ({ at, text: '', kind: 'measure' as const })), false);
    return placed.length === points.length ? placed.map((p): [number, number] => [p.x, p.y]) : null;
  }

  /** Labels at scene points, placed on screen (CSS pixels from the viewport's top-left); those behind the camera, and unless `cull` is false those off screen, left out. */
  private toScreen(labels: readonly { at: Vec3; text: string; kind: PlacedLabel['kind'] }[], cull = true): PlacedLabel[] {
    if (!this.ready || this.disposed) return [];
    const view = this.grw.getApiSpecificRenderWindow();
    const renderer = this.grw.getRenderer();
    const rect = this.container.getBoundingClientRect();
    const [width] = view.getSize();
    if (!rect.width || !rect.height) return [];
    const scale = width / rect.width;
    const ve = this.store.doc.scene.verticalExaggeration;
    const placed: PlacedLabel[] = [];
    for (const l of labels) {
      const [x, y, z] = l.at;
      const [dx, dy, dz] = view.worldToDisplay(x, y, z * ve, renderer);
      if (!(dz >= 0 && dz <= 1)) continue;
      const px = dx / scale;
      const py = rect.height - dy / scale;
      if (cull && (px < -50 || py < -20 || px > rect.width + 50 || py > rect.height + 20)) continue;
      placed.push({ text: l.text, kind: l.kind, x: px, y: py });
    }
    return placed;
  }

  private horizontalUnit() {
    return horizontalUnit(this.transform?.linearUnitMeters ?? 0);
  }

  /** Turns the measuring tool on or off; what it measured stays in the document. */
  setMeasuring(active: boolean): void {
    if (active === this.current.measure.active) return;
    this.update({ measure: { ...this.current.measure, active } });
  }

  private applyMeasurement(doc: ViewerDocument): void {
    const points = doc.measurement.points.map(([x, y, z]): Vec3 => [x, y, z]);
    if (!this.measureLayer && points.length) {
      this.measureLayer = new MeasureLayer();
      this.measureLayer.setZScale(doc.scene.verticalExaggeration);
      for (const actor of this.measureLayer.actors) this.grw.getRenderer().addActor(actor);
    }
    this.measureLayer?.setPoints(points);
    const on = doc.measurement.on.map((id) => (id === null ? null : (this.entries.get(id)?.info.label ?? id)));
    this.update({ measure: { active: this.current.measure.active, points, on, rows: measurementRows(points, this.horizontalUnit()) } });
  }

  /**
   * The scene point drawn at viewport pixel (px, py), feet, for measuring to: on a surface, mesh or
   * point exactly (`on` is its layer's id), else on whatever the depth buffer shows.
   */
  async measurePointAt(px: number, py: number): Promise<{ at: Vec3; on: string | null } | null> {
    const hit = await this.pick(px, py);
    if (hit) return { at: [hit.x, hit.y, hit.z], on: hit.layer };
    const world = await this.pickWorld(px, py);
    if (!world) return null;
    return { at: [world[0], world[1], world[2] / this.store.doc.scene.verticalExaggeration], on: null };
  }

  /** The ground under the centre of the view, scene x and y; null when the centre shows nothing. */
  async viewCentre(): Promise<[number, number] | null> {
    const rect = this.container.getBoundingClientRect();
    const hit = await this.pickWorld(rect.width / 2, rect.height / 2);
    return hit && [hit[0], hit[1]];
  }

  private frame(): DomainFrame {
    return domainFrame(this.sceneBounds(1), this.store.doc.scene.verticalExaggeration);
  }

  /** The dataset's bounds: the domain, which the camera frame and the default view are built on. */
  private sceneBounds(zScale: number): Bounds {
    const d = this.dataDomain;
    if (d) return [d[0], d[1], d[2], d[3], d[4] * zScale, d[5] * zScale];
    const b: Bounds = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
    for (const entry of this.entries.values()) {
      const view = entry.view;
      if (entry.info.origin !== 'dataset' || !(view instanceof SurfaceLayer)) continue;
      const d = view.dataBounds;
      const [ox, oy, oz] = view.origin;
      b[0] = Math.min(b[0], d[0] + ox);
      b[1] = Math.max(b[1], d[1] + ox);
      b[2] = Math.min(b[2], d[2] + oy);
      b[3] = Math.max(b[3], d[3] + oy);
      b[4] = Math.min(b[4], (d[4] + oz) * zScale);
      b[5] = Math.max(b[5], (d[5] + oz) * zScale);
    }
    return b;
  }

  /** Oblique view from the SE, looking NW and down. */
  private applyDefaultCamera(): void {
    if (!this.hasDomain()) return;
    const renderer = this.grw.getRenderer();
    const camera = renderer.getActiveCamera();
    const b = this.sceneBounds(this.store.doc.scene.verticalExaggeration);
    const focal: Vec3 = [(b[0] + b[1]) / 2, (b[2] + b[3]) / 2, (b[4] + b[5]) / 2];
    camera.setFocalPoint(...focal);
    camera.setPosition(focal[0] + 1, focal[1] - 1, focal[2] + 0.8);
    camera.setViewUp(0, 0, 1);
    renderer.resetCamera(b);
    renderer.resetCameraClippingRange();
    this.render();
    this.viewChanged();
  }

  private worldCamera(): CameraState {
    return readCamera(this.grw.getRenderer().getActiveCamera());
  }

  private setWorldCamera(c: CameraState): void {
    if (this.disposed) return;
    const renderer = this.grw.getRenderer();
    writeCamera(renderer.getActiveCamera(), c);
    renderer.resetCameraClippingRange();
    this.render();
    // Remote-layer planning follows the view, but need not run on every frame of a move.
    const now = performance.now();
    if (now - this.lastViewChanged > VIEW_CHANGED_INTERVAL_MS) {
      this.lastViewChanged = now;
      this.viewChanged();
    }
  }

  private recordCamera(): void {
    // Mid-move cameras are not recorded; the move records its end when it settles.
    if (!this.ready || this.disposed || !this.hasDomain() || this.motion.moving) return;
    try {
      this.store.set(['camera'], toDomainFrame(this.worldCamera(), this.frame()), ENGINE);
    } catch (err) {
      // A camera beyond the document's bounds (zoomed far out) is kept in the scene only.
      if (!(err instanceof DocumentError)) throw err;
    }
  }

  private viewChanged(): void {
    for (const entry of this.entries.values()) entry.remote?.controller.viewChanged();
    this.updateOutlines();
    for (const entry of this.entries.values()) {
      if (entry.view instanceof TiledImageLayer) entry.view.setView(this.tileView(entry.info.id));
    }
  }

  /**
   * What a tiled image plans its tiles from: the view on a plane at the height of the surface it is
   * draped on (its median), so a close view of a deep surface still finds ground.
   */
  private tileView(id: string): { footprint: Footprint; linearUnitMeters: number } | null {
    if (!this.transform) return null;
    const target = this.drapeTargetFor(this.store.doc.layers[id]);
    const footprint = this.viewFootprint(undefined, target ? medianHeight(target.grid.values) : undefined);
    return footprint && { footprint, linearUnitMeters: this.transform.linearUnitMeters };
  }

  /** Recomputes the shown fetch-area outlines from the current view; needs no data or requests. */
  private updateOutlines(): void {
    const transform = this.transform;
    const z = this.datasetFlat()?.grid.values[0];
    const footprint = this.viewFootprint();
    let any = false;
    for (const entry of this.entries.values()) {
      const remote = entry.remote;
      if (!remote || !this.store.doc.remote[entry.info.id]?.outline) continue;
      const ring = transform && footprint && z !== undefined ? remote.source.fetchArea?.(footprint, transform) : null;
      remote.outline.setOutline(ring && transform && z !== undefined ? outlineToScene(ring, transform, z, this.sceneOrigin) : null);
      any = true;
    }
    if (any) this.render();
  }

  private remoteView(): RemoteView | null {
    const transform = this.transform;
    const footprint = this.viewFootprint();
    if (!transform || !footprint) return null;
    return { footprint, ctx: { transform, origin: this.sceneOrigin, fetch: (url, init) => fetch(url, init) } };
  }

  // Status

  private update(patch: Partial<EngineStatus>): void {
    if (this.disposed) return;
    this.current = { ...this.current, ...patch };
    for (const l of this.statusListeners) l(this.current);
  }

  private publishLayers(): void {
    const layers = [...this.entries.values()]
      .map((e, at) => ({ e, at }))
      .sort((a, b) => KIND_ORDER[a.e.info.kind] - KIND_ORDER[b.e.info.kind] || a.at - b.at)
      .map(
        ({ e }): LayerStatus => ({
          ...e.info,
          data: e.data,
          error: e.error,
          ...(e.image ? { image: e.image } : {}),
          ...(e.hole ? { hole: this.holeStatus(e) } : {}),
          ...(e.pointsStatus ? { points: e.pointsStatus } : {}),
          ...(e.meshStatus ? { mesh: e.meshStatus } : {}),
          ...(e.stream
            ? { progress: { done: e.stream.done, total: e.stream.total, active: e.stream.job !== null }, warnings: e.stream.warnings }
            : {}),
        }),
      );
    this.update({ layers });
  }

  private holeStatus(entry: LayerEntry): HoleStatus {
    const set = entry.hole!.set;
    let status = this.holeStatuses.get(set);
    if (!status) {
      const summaries = Object.fromEntries(set.properties.map((p) => [p.name, propertySummary(set, p.name)]));
      status = {
        set: entry.info.group?.id ?? entry.info.id,
        properties: set.properties,
        meta: set.meta,
        summaries,
        crs: this.holeSetCrs.get(set) ?? null,
        projected: set.holes.some((h) => h.xy !== undefined),
      };
      this.holeStatuses.set(set, status);
    }
    return status;
  }

  private publishDrapeTargets(): void {
    if (!this.transform) return;
    this.update({ drapeTargets: this.drapeTargets().map(({ id, label }) => ({ id, label })) });
  }

  private updateRemote(id: string, patch: Partial<RemoteRuntime>): void {
    const prev = this.current.remote[id];
    if (!prev && !patch.state) return;
    this.update({ remote: { ...this.current.remote, [id]: { ...(prev ?? { legend: null }), ...patch } as RemoteRuntime } });
  }
}

/** Median of the finite values, sampled to at most about 4096 of them. */
function medianHeight(values: ArrayLike<number>): number | undefined {
  const step = Math.max(1, Math.floor(values.length / 4096));
  const sample: number[] = [];
  for (let k = 0; k < values.length; k += step) if (Number.isFinite(values[k])) sample.push(values[k]);
  if (sample.length === 0) return undefined;
  sample.sort((a, b) => a - b);
  return sample[sample.length >> 1];
}
