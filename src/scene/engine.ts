import '@kitware/vtk.js/Rendering/Profiles/Geometry';
import vtkGenericRenderWindow from '@kitware/vtk.js/Rendering/Misc/GenericRenderWindow';
import type { vtkColorTransferFunction } from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import type { vtkInteractorStyle } from '@kitware/vtk.js/Rendering/Core/InteractorStyle';
import { DATA_BASE_URL, DatasetMissingError, loadDataset, type Dataset, type Fetch, type Surface } from '../data/dataset';
import { loadSceneTransform, type SceneTransform } from '../geo/crs';
import {
  domainExtent,
  domainFrame,
  fromDomainFrame,
  toDomainFrame,
  type CameraState,
  type DomainFrame,
} from '../model/camera';
import { diffDocuments, everything, type DocumentDiff } from '../model/diff';
import { defaultSurfaceSettings, DocumentError, documentFor, type Change, type ViewerDocument } from '../model/document';
import type { DocumentStore, Origin } from '../model/store';
import { RemoteLayerController, type RemoteState, type RemoteView } from '../remote/controller';
import type { RemoteSource } from '../remote/types';
import { FLAT_TARGET_ID, flatDrapeTarget, projectLines, type BoundaryData, type DrapeTarget } from './boundaries/drape';
import { BoundaryLayer, type BoundaryKind } from './boundaryLayer';
import { applyColormap, applyElevationRange, buildElevationLut, cssGradient } from './colorMap';
import { colorRanges, type Range, type ScaleMember } from './colorScale';
import { FetchOutlineLayer, outlineToScene } from './fetchOutline';
import { computeFootprint, type Box, type Footprint } from './footprint';
import { SurfaceLayer, type Bounds, type Vec3 } from './layers';
import { CameraMotion } from './motion';
import { PointCloudLayer, type PointCloudData } from './pointCloud';
import { BACKGROUNDS, type Theme } from '../theme';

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

export interface BoundaryRuntime {
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string;
  attribution: string;
  /** Surfaces the lines can drape on, the flat plane first. */
  targets: { id: string; label: string }[];
}

/** What the engine derives from the data and the document; the UI shows it but never sets it. */
export interface EngineStatus {
  phase: 'loading' | 'ready' | 'missing' | 'error';
  error: string;
  datumWarning: string;
  /** Ids of a saved view that the dataset does not have. */
  ignoredIds: string[];
  /** In display order. */
  surfaces: { id: string; label: string; color: string }[];
  /** The range the surfaces' elevation colors span. */
  legend: Legend;
  /** Empty without a coordinate system. */
  remote: Record<string, RemoteRuntime>;
  /** Null without a coordinate system. */
  boundaries: BoundaryRuntime | null;
  /** Half extents of the domain in the domain frame, before vertical exaggeration. */
  extent: Vec3 | null;
}

export interface EngineOptions {
  store: DocumentStore;
  baseUrl?: string;
  fetch?: Fetch;
  /** Applied when the dataset loads, for the surfaces and sources it has. */
  initialView?: ViewerDocument;
  /** Remote layers offered; each needs the dataset's coordinate system. */
  sources: RemoteSource<object>[];
  theme?: Theme;
}

const VIEW_CHANGED_INTERVAL_MS = 500;
const KINDS: BoundaryKind[] = ['state', 'county'];

/**
 * The vtk.js scene. It draws what the document says, writes the camera back to it, and reports
 * what it derives (load state, legends, remote layer progress) through `status`. Nothing here
 * depends on Vue: any UI, or a remote peer through the store, can drive it.
 */
export class SceneEngine {
  private readonly store: DocumentStore;
  private readonly baseUrl: string;
  private readonly fetchFn: Fetch;
  private readonly initialView?: ViewerDocument;
  private readonly sources: RemoteSource<object>[];

  private grw: vtkGenericRenderWindow;
  private resizeObserver: ResizeObserver;
  private subscriptions: { unsubscribe(): void }[] = [];
  private unsubscribeStore: () => void;
  private interactionListeners = new Set<() => void>();
  /** Each remote layer's latest points, for {@link layerData}. */
  private remoteData = new Map<string, PointCloudData>();
  /** Surface changes asked for before the dataset loaded; null removes. */
  private pendingSurfaces = new Map<string, Surface | null>();
  private statusListeners = new Set<(s: EngineStatus) => void>();
  private current: EngineStatus = {
    phase: 'loading',
    error: '',
    datumWarning: '',
    ignoredIds: [],
    surfaces: [],
    legend: { range: [0, 0], gradient: '' },
    remote: {},
    boundaries: null,
    extent: null,
  };

  private ready = false;
  private disposed = false;
  private layers: SurfaceLayer[] = [];
  private surfaceEntries: Surface[] = [];
  private elevationLut: vtkColorTransferFunction | null = null;
  /** zmin to zmax over all surfaces: their range when not sharing a scale. */
  private surfaceRange: Range | null = null;
  private transform: SceneTransform | null = null;
  private remotes = new Map<string, { layer: PointCloudLayer; controller: RemoteLayerController<object> }>();
  private outlines = new Map<string, FetchOutlineLayer>();
  private remoteOrigin: Vec3 = [0, 0, 0];
  /** Top of the shown remote layers without stray spikes, for the flat drape plane. */
  private remoteTop: number | null = null;
  private boundaryLayer: BoundaryLayer | null = null;
  private boundaryLoading: Promise<void> | null = null;
  private lastViewChanged = 0;
  readonly motion: CameraMotion;

  constructor(container: HTMLElement, opts: EngineOptions) {
    this.store = opts.store;
    this.baseUrl = opts.baseUrl ?? DATA_BASE_URL;
    this.fetchFn = opts.fetch ?? ((url) => fetch(url));
    this.initialView = opts.initialView;
    this.sources = opts.sources;

    this.grw = vtkGenericRenderWindow.newInstance({ background: BACKGROUNDS[opts.theme ?? 'dark'], listenWindowResize: false });
    this.grw.setContainer(container);
    this.grw.resize();
    this.resizeObserver = new ResizeObserver(() => {
      this.grw.resize();
      this.viewChanged();
    });
    this.resizeObserver.observe(container);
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
      style.onStartInteractionEvent(() => {
        this.motion.stop();
        for (const l of this.interactionListeners) l();
      }),
      style.onEndInteractionEvent(() => {
        this.viewChanged();
        this.recordCamera();
      }),
    );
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

  /** Applies a saved view to this dataset; ids it does not have are reported in `status.ignoredIds`. */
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
    const remote = this.remotes.get(id);
    if (!remote) return;
    const state = remote.controller.state;
    // Fetch first, so that showing the layer does not start a second plan.
    void remote.controller.fetch({ confirmed: state.status === 'over-budget' && state.planCurrent });
    this.store.set(['remote', id, 'visible'], true, ENGINE);
  }

  checkRemote(id: string): void {
    void this.remotes.get(id)?.controller.check();
  }

  cancelRemote(id: string): void {
    this.remotes.get(id)?.controller.cancel();
  }

  // Layers by id, for programs driving the viewer (the notebook widget)

  /** A surface's grid, or a remote layer's latest points; null for an unknown id or a remote layer not fetched yet. */
  layerData(id: string): { surface: Surface } | { points: PointCloudData; label: string; attribution: string } | null {
    const surface = this.surfaceEntries.find((s) => s.id === id);
    if (surface) return { surface };
    const source = this.sources.find((s) => s.id === id);
    const points = this.remoteData.get(id);
    return source && points ? { points, label: source.label, attribution: source.attribution } : null;
  }

  /**
   * Replaces the surface with the same id, or adds it on top. Its settings in the document are kept;
   * a new one is shown. The camera stays where it is in the scene.
   */
  putSurface(entry: Surface): void {
    if (this.sources.some((s) => s.id === entry.id)) throw new Error(`${entry.id} is a remote layer's id`);
    if (!this.ready) {
      this.pendingSurfaces.set(entry.id, entry);
      return;
    }
    const layer = new SurfaceLayer(entry);
    const at = this.surfaceEntries.findIndex((s) => s.id === entry.id);
    if (at >= 0) {
      this.removeActors(this.layers[at]);
      this.layers[at].dispose();
      this.layers[at] = layer;
      this.surfaceEntries[at] = entry;
    } else {
      this.layers.push(layer);
      this.surfaceEntries.push(entry);
    }
    for (const actor of layer.actors) this.grw.getRenderer().addActor(actor);
    const doc = this.store.doc;
    const settings = doc.surfaces[entry.id] ?? this.initialView?.surfaces[entry.id] ?? defaultSurfaceSettings();
    layer.setZScale(doc.scene.verticalExaggeration);
    layer.setVisible(settings.visible);
    layer.setOpacity(settings.opacity);
    layer.setElevationColoring(doc.scene.colorMode === 'elevation' ? this.elevationLut : null);
    this.surfacesChanged();
    if (!doc.surfaces[entry.id]) this.store.set(['surfaces', entry.id], settings, ENGINE);
  }

  /** Removes a surface; the last one cannot be removed. */
  removeSurface(id: string): void {
    if (!this.ready) {
      this.pendingSurfaces.set(id, null);
      return;
    }
    const at = this.surfaceEntries.findIndex((s) => s.id === id);
    if (at < 0) return;
    if (this.layers.length === 1) throw new Error('the last surface cannot be removed');
    this.removeActors(this.layers[at]);
    this.layers[at].dispose();
    this.layers.splice(at, 1);
    this.surfaceEntries.splice(at, 1);
    this.surfacesChanged();
    const doc = this.store.doc;
    const { [id]: _removed, ...surfaces } = doc.surfaces;
    const changes: Change[] = [{ path: ['surfaces'], value: surfaces }];
    if (doc.boundaries.drapeTarget === id) changes.push({ path: ['boundaries', 'drapeTarget'], value: null });
    this.store.apply(changes, ENGINE);
  }

  private removeActors(layer: SurfaceLayer): void {
    for (const actor of layer.actors) this.grw.getRenderer().removeActor(actor);
  }

  /** After the set of surfaces or their data changed: ranges, legends, drape targets, extent. */
  private surfacesChanged(): void {
    const entries = this.surfaceEntries;
    this.surfaceRange = [Math.min(...entries.map((e) => e.zmin)), Math.max(...entries.map((e) => e.zmax))];
    this.update({
      surfaces: entries.map(({ id, label, color }) => ({ id, label, color })),
      extent: domainExtent(this.sceneBounds(1)),
    });
    this.colorScalesChanged();
    if (this.current.boundaries) {
      this.updateBoundaries({ targets: this.drapeTargets().map(({ id, label }) => ({ id, label })) });
      if (this.current.boundaries.status === 'ready') this.boundaryLayer?.setDrapeTarget(this.drapeTarget(this.store.doc));
    }
    this.grw.getRenderer().resetCameraClippingRange();
    this.render();
    // The domain frame follows the surfaces' extent: record the unmoved camera in the new frame.
    this.recordCamera();
  }

  /**
   * Null until the CRS is loaded. The ground in view is clipped to the surfaces' extent. `maxDistance`
   * is in scene units; by default, corners past the horizon reach across the whole extent.
   */
  viewFootprint(maxDistance?: number, groundFt?: number): Footprint | null {
    const transform = this.transform;
    if (!transform || this.layers.length === 0) return null;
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

  dispose(): void {
    this.disposed = true;
    this.motion.stop();
    this.unsubscribeStore();
    this.resizeObserver.disconnect();
    for (const s of this.subscriptions) s.unsubscribe();
    this.subscriptions = [];
    for (const { layer, controller } of this.remotes.values()) {
      controller.dispose();
      layer.dispose();
    }
    this.remotes.clear();
    for (const outline of this.outlines.values()) outline.dispose();
    this.outlines.clear();
    this.boundaryLayer?.dispose();
    this.boundaryLayer = null;
    for (const layer of this.layers) layer.dispose();
    this.layers = [];
    this.elevationLut?.delete();
    this.elevationLut = null;
    this.grw.delete();
    this.statusListeners.clear();
    this.interactionListeners.clear();
    this.remoteData.clear();
  }

  // Loading

  private documentTarget() {
    return {
      surfaceIds: this.surfaceEntries.map((s) => s.id),
      remote: this.sources.map((s) => ({ id: s.id, defaultSettings: s.defaultSettings })),
    };
  }

  private async loadScene(): Promise<void> {
    const dataset = await loadDataset(this.baseUrl, this.fetchFn);
    if (this.disposed) return;
    const entries = dataset.surfaces;
    this.surfaceEntries = entries;
    this.layers = entries.map((e) => new SurfaceLayer(e));
    const zmin = Math.min(...entries.map((e) => e.zmin));
    const zmax = Math.max(...entries.map((e) => e.zmax));
    this.surfaceRange = [zmin, zmax];

    const { doc, ignored } = documentFor(this.documentTarget(), this.initialView);
    this.store.replace(doc, LOAD);
    this.elevationLut = buildElevationLut(zmin, zmax, doc.scene.colormap);
    const renderer = this.grw.getRenderer();
    for (const layer of this.layers) for (const actor of layer.actors) renderer.addActor(actor);

    this.ready = true;
    this.update({
      phase: 'ready',
      ignoredIds: ignored,
      surfaces: entries.map(({ id, label, color }) => ({ id, label, color })),
      legend: { range: [zmin, zmax], gradient: cssGradient(this.elevationLut, zmin, zmax) },
      extent: domainExtent(this.sceneBounds(1)),
    });
    this.applyDiff(everything(this.store.doc), this.store.doc, LOAD);
    for (const [id, entry] of this.pendingSurfaces) {
      try {
        if (entry) this.putSurface(entry);
        else this.removeSurface(id);
      } catch (err) {
        console.error(err);
      }
    }
    if (this.pendingSurfaces.size > 0) {
      // Surfaces added since the view was saved are not missing from it.
      this.update({ ignoredIds: this.current.ignoredIds.filter((id) => !this.surfaceEntries.some((s) => s.id === id)) });
    }
    this.pendingSurfaces.clear();

    await this.loadCrs(dataset);
    if (this.disposed) return;
    this.createRemoteLayers();
    this.createBoundaryLayer();
  }

  /** A CRS that cannot be read leaves the surfaces usable, so it only warns. */
  private async loadCrs(dataset: Dataset): Promise<void> {
    try {
      this.transform = await loadSceneTransform(dataset.layout, this.baseUrl, this.fetchFn);
      this.update({ datumWarning: this.transform.datumWarning ?? '' });
    } catch (err) {
      console.error(err);
      this.update({ datumWarning: `Coordinate system unavailable: ${err instanceof Error ? err.message : String(err)}` });
    }
  }

  /** Layers start empty. They need the CRS, so there are none without it. */
  private createRemoteLayers(): void {
    if (!this.transform) return;
    const renderer = this.grw.getRenderer();
    const b = this.sceneBounds(1);
    this.remoteOrigin = [Math.round((b[0] + b[1]) / 2), Math.round((b[2] + b[3]) / 2), 0];
    const ve = this.store.doc.scene.verticalExaggeration;
    const runtime: Record<string, RemoteRuntime> = {};

    for (const source of this.sources) {
      const layer = new PointCloudLayer(source.id, source.label);
      layer.setZScale(ve);
      for (const actor of layer.actors) renderer.addActor(actor);
      const outline = new FetchOutlineLayer(source.id, this.remoteOrigin);
      outline.setZScale(ve);
      renderer.addActor(outline.actor);
      this.outlines.set(source.id, outline);

      const controller = new RemoteLayerController<object>({
        source,
        getView: () => this.remoteView(),
        onChange: (state) => this.updateRemote(source.id, { state }),
        layer: {
          setData: (data) => {
            layer.setData(data);
            this.remoteData.set(source.id, data);
            this.colorScalesChanged();
            this.remoteTopChanged();
            renderer.resetCameraClippingRange();
            this.render();
          },
        },
      });
      this.remotes.set(source.id, { layer, controller });
      runtime[source.id] = { state: controller.state, legend: null };
    }
    this.update({ remote: runtime });
    const doc = this.store.doc;
    for (const [id, d] of Object.entries(everything(doc).remote)) this.applyRemote(id, d, doc);
    this.render();
  }

  /** Lines start hidden. They need the CRS, so there are none without it. */
  private createBoundaryLayer(): void {
    if (!this.transform) return;
    const b = this.sceneBounds(1);
    const layer = new BoundaryLayer([Math.round((b[0] + b[1]) / 2), Math.round((b[2] + b[3]) / 2), 0]);
    layer.setZScale(this.store.doc.scene.verticalExaggeration);
    for (const actor of layer.actors) this.grw.getRenderer().addActor(actor);
    this.boundaryLayer = layer;
    this.update({ boundaries: { status: 'idle', error: '', attribution: '', targets: this.drapeTargets().map(({ id, label }) => ({ id, label })) } });
    this.applyBoundaries(KINDS, { state: ['color', 'width'], county: ['color', 'width'] }, true, this.store.doc);
  }

  // Applying the document

  private applyDiff(d: DocumentDiff, doc: ViewerDocument, origin: Origin): void {
    if (d.verticalExaggeration) this.applyVerticalExaggeration(doc.scene.verticalExaggeration);
    for (const id of d.surfaces) {
      const layer = this.layers.find((l) => l.id === id);
      const s = doc.surfaces[id];
      if (!layer || !s) continue;
      layer.setVisible(s.visible);
      layer.setOpacity(s.opacity);
    }
    if (d.colorMode) {
      for (const layer of this.layers) layer.setElevationColoring(doc.scene.colorMode === 'elevation' ? this.elevationLut : null);
    }
    if (d.colormap && this.elevationLut) applyColormap(this.elevationLut, doc.scene.colormap);
    for (const [id, r] of Object.entries(d.remote)) this.applyRemote(id, r, doc);
    if (d.colorMode || d.colormap || d.surfacesShareScale || d.surfaces.length || Object.keys(d.remote).length) {
      this.colorScalesChanged();
    }
    if (d.lines.length || d.drapeTarget) this.applyBoundaries(d.lines, d.lineFields, d.drapeTarget, doc);
    if (d.camera && origin !== ENGINE) this.applyDocumentCamera(doc.camera, origin);
    this.render();
  }

  private applyVerticalExaggeration(ve: number): void {
    for (const layer of this.layers) layer.setZScale(ve);
    for (const { layer } of this.remotes.values()) layer.setZScale(ve);
    this.boundaryLayer?.setZScale(ve);
    for (const outline of this.outlines.values()) outline.setZScale(ve);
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
    const remote = this.remotes.get(id);
    const r = doc.remote[id];
    if (!remote || !r) return;
    const { layer, controller } = remote;
    for (const field of d.fields) {
      switch (field) {
        case 'visible':
          layer.setVisible(r.visible);
          controller.setActive(r.visible);
          this.remoteTopChanged();
          this.grw.getRenderer().resetCameraClippingRange();
          break;
        case 'outline':
          this.outlines.get(id)?.setVisible(r.outline);
          if (r.outline) this.updateOutlines();
          break;
        case 'pointSize':
          layer.setPointSize(r.pointSize);
          break;
        case 'opacity':
          layer.setOpacity(r.opacity);
          break;
        case 'colormap':
          layer.setColormap(r.colormap);
          this.updateRemoteLegend(id);
          break;
      }
    }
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

  private applyBoundaries(
    kinds: BoundaryKind[],
    fields: DocumentDiff['lineFields'],
    drape: boolean,
    doc: ViewerDocument,
  ): void {
    const layer = this.boundaryLayer;
    if (!layer) return;
    let shownChanged = false;
    for (const kind of kinds) {
      const f = fields[kind] ?? [];
      const s = doc.boundaries[kind];
      if (f.includes('color') || f.includes('width')) layer.setStyle(kind, { color: s.color, width: s.width });
      if (f.includes('visible')) shownChanged = true;
    }
    if (drape && this.current.boundaries?.status === 'ready') layer.setDrapeTarget(this.drapeTarget(doc));
    if (shownChanged || (kinds.length === KINDS.length && drape)) void this.applyShownBoundaries();
  }

  /** The JSON is large, so it is loaded the first time a line type is shown. */
  private async applyShownBoundaries(): Promise<void> {
    const layer = this.boundaryLayer;
    if (!layer) return;
    const wanted = () => this.store.doc.boundaries;
    if (wanted().state.visible || wanted().county.visible) await this.ensureBoundariesLoaded();
    if (this.disposed || layer !== this.boundaryLayer) return;
    // Reads the document after loading, so lines hidden meanwhile stay hidden.
    const ready = this.current.boundaries?.status === 'ready';
    for (const kind of KINDS) layer.setKindVisible(kind, ready && wanted()[kind].visible);
    this.render();
  }

  private ensureBoundariesLoaded(): Promise<void> {
    const layer = this.boundaryLayer;
    const transform = this.transform;
    if (!layer || !transform || this.current.boundaries?.status === 'ready') return Promise.resolve();
    this.boundaryLoading ??= (async () => {
      this.updateBoundaries({ status: 'loading' });
      try {
        const data = (await import('./boundaries/il-boundaries.json')).default as unknown as BoundaryData;
        layer.setLines('state', projectLines(data.state, transform));
        layer.setLines('county', projectLines(data.county, transform));
        layer.setDrapeTarget(this.drapeTarget(this.store.doc));
        layer.attribution = `${data.source}, ${data.vintage}`;
        this.updateBoundaries({ status: 'ready', attribution: layer.attribution });
      } catch (err) {
        console.error(err);
        this.updateBoundaries({ status: 'error', error: err instanceof Error ? err.message : String(err) });
        this.boundaryLoading = null;
      }
    })();
    return this.boundaryLoading;
  }

  private drapeTargets(): DrapeTarget[] {
    const flat = flatDrapeTarget(this.surfaceEntries, this.remoteTop);
    return flat ? [flat, ...this.surfaceEntries] : [...this.surfaceEntries];
  }

  private drapeTarget(doc: ViewerDocument): DrapeTarget | null {
    const targets = this.drapeTargets();
    const id = doc.boundaries.drapeTarget;
    return (id === null ? targets[0] : targets.find((t) => t.id === id)) ?? targets[0] ?? null;
  }

  // Colors

  /** zmin to zmax of the shown surfaces, or null when none is shown or they are not colored by elevation. */
  private shownSurfaceRange(doc: ViewerDocument): Range | null {
    if (doc.scene.colorMode !== 'elevation') return null;
    let lo = Infinity;
    let hi = -Infinity;
    for (const entry of this.surfaceEntries) {
      if (!doc.surfaces[entry.id]?.visible) continue;
      lo = Math.min(lo, entry.zmin);
      hi = Math.max(hi, entry.zmax);
    }
    return lo <= hi ? [lo, hi] : null;
  }

  /** Applies the shared or own color range to the surfaces and every remote layer, and updates the legends. */
  private colorScalesChanged(): void {
    const doc = this.store.doc;
    const remoteLayers = this.sources.map((s) => ({ id: s.id, layer: this.remotes.get(s.id)?.layer }));
    const members: ScaleMember[] = [
      { own: this.surfaceRange, contributes: doc.scene.surfacesShareScale ? this.shownSurfaceRange(doc) : null },
      ...remoteLayers.map(({ id, layer }) => ({
        own: layer?.elevationRange ?? null,
        contributes: doc.remote[id]?.visible ? (layer?.elevationRange ?? null) : null,
      })),
    ];
    const [surfaces, ...remoteRanges] = colorRanges(members, true);
    if (this.elevationLut && surfaces) {
      const [lo, hi] = surfaces;
      // A zero-width mapping range cannot be sampled.
      applyElevationRange(this.elevationLut, lo, hi > lo ? hi : lo + 1);
      this.update({ legend: { range: [lo, hi], gradient: cssGradient(this.elevationLut, lo, hi) } });
    }
    for (const [i, { id, layer }] of remoteLayers.entries()) {
      if (!layer) continue;
      const range = remoteRanges[i];
      layer.setColorRange(range && range !== layer.elevationRange ? range : null);
      this.updateRemoteLegend(id);
    }
  }

  private updateRemoteLegend(id: string): void {
    const layer = this.remotes.get(id)?.layer;
    if (!layer) return;
    const range = layer.colorRange;
    this.updateRemote(id, { legend: range && { range, gradient: cssGradient(layer.lut, ...range) } });
  }

  /** The flat drape plane stays above the shown remote layers, apart from their stray spikes. */
  private remoteTopChanged(): void {
    const doc = this.store.doc;
    const tops: number[] = [];
    for (const [id, { layer }] of this.remotes) {
      if (doc.remote[id]?.visible && layer.elevationRange && layer.top !== null) tops.push(layer.top);
    }
    const top = tops.length > 0 ? Math.max(...tops) : null;
    if (top === this.remoteTop) return;
    this.remoteTop = top;
    if (!this.current.boundaries) return;
    this.updateBoundaries({ targets: this.drapeTargets().map(({ id, label }) => ({ id, label })) });
    const target = doc.boundaries.drapeTarget ?? FLAT_TARGET_ID;
    if (target === FLAT_TARGET_ID && this.current.boundaries.status === 'ready') {
      this.boundaryLayer?.setDrapeTarget(this.drapeTarget(doc));
    }
  }

  // View

  private render(): void {
    if (!this.disposed) this.grw.getRenderWindow().render();
  }

  private frame(): DomainFrame {
    return domainFrame(this.sceneBounds(1), this.store.doc.scene.verticalExaggeration);
  }

  private sceneBounds(zScale: number): Bounds {
    const b: Bounds = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
    for (const layer of this.layers) {
      const d = layer.dataBounds;
      const [ox, oy, oz] = layer.origin;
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
    if (this.layers.length === 0) return;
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
    const camera = this.grw.getRenderer().getActiveCamera();
    return {
      position: camera.getPosition(),
      focalPoint: camera.getFocalPoint(),
      viewUp: camera.getViewUp(),
      viewAngle: camera.getViewAngle(),
      parallel: camera.getParallelProjection(),
      parallelScale: camera.getParallelScale(),
    };
  }

  private setWorldCamera(c: CameraState): void {
    if (this.disposed) return;
    const renderer = this.grw.getRenderer();
    const camera = renderer.getActiveCamera();
    camera.setPosition(...c.position);
    camera.setFocalPoint(...c.focalPoint);
    camera.setViewUp(...c.viewUp);
    camera.setViewAngle(c.viewAngle);
    camera.setParallelProjection(c.parallel);
    camera.setParallelScale(c.parallelScale);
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
    if (!this.ready || this.disposed || this.layers.length === 0 || this.motion.moving) return;
    try {
      this.store.set(['camera'], toDomainFrame(this.worldCamera(), this.frame()), ENGINE);
    } catch (err) {
      // A camera beyond the document's bounds (zoomed far out) is kept in the scene only.
      if (!(err instanceof DocumentError)) throw err;
    }
  }

  private viewChanged(): void {
    for (const { controller } of this.remotes.values()) controller.viewChanged();
    this.updateOutlines();
  }

  /** Recomputes the shown fetch-area outlines from the current view; needs no data or requests. */
  private updateOutlines(): void {
    const transform = this.transform;
    const z = flatDrapeTarget(this.surfaceEntries)?.grid.values[0];
    const footprint = this.viewFootprint();
    let any = false;
    for (const source of this.sources) {
      const outline = this.outlines.get(source.id);
      if (!outline || !this.store.doc.remote[source.id]?.outline) continue;
      const ring = transform && footprint && z !== undefined ? source.fetchArea?.(footprint, transform) : null;
      outline.setOutline(ring && transform && z !== undefined ? outlineToScene(ring, transform, z, this.remoteOrigin) : null);
      any = true;
    }
    if (any) this.render();
  }

  private remoteView(): RemoteView | null {
    const transform = this.transform;
    const footprint = this.viewFootprint();
    if (!transform || !footprint) return null;
    return { footprint, ctx: { transform, origin: this.remoteOrigin, fetch: (url, init) => fetch(url, init) } };
  }

  // Status

  private update(patch: Partial<EngineStatus>): void {
    if (this.disposed) return;
    this.current = { ...this.current, ...patch };
    for (const l of this.statusListeners) l(this.current);
  }

  private updateRemote(id: string, patch: Partial<RemoteRuntime>): void {
    const prev = this.current.remote[id];
    if (!prev && !patch.state) return;
    this.update({ remote: { ...this.current.remote, [id]: { ...(prev ?? { legend: null }), ...patch } as RemoteRuntime } });
  }

  private updateBoundaries(patch: Partial<BoundaryRuntime>): void {
    if (!this.current.boundaries) return;
    this.update({ boundaries: { ...this.current.boundaries, ...patch } });
  }
}
