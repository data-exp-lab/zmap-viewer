import type vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import type { TileSource } from '../geo/geotiff';
import type { ToRasterCrs } from '../geo/raster';
import type { DrapeTarget } from './boundaries/drape';
import type { Footprint } from './footprint';
import { ImageLayer } from './imageLayer';
import type { Vec3 } from './layers';
import { TileLoader, type TileKey } from './tileLoader';
import { TileMosaic } from './tileMosaic';
import { planTiles, type TilePlan } from './tilePlan';
import type { ColormapName } from '../model/colormaps';

/** Tiles of the coarsest level are always wanted, as a fallback, when there are at most this many. */
const FALLBACK_TILES = 16;
/**
 * Largest mosaic side for images drawn by value: a node per pixel, so 1024² is about a million
 * nodes, the same budget as a whole image (`MAX_VALUE_NODES`).
 */
const VALUE_MOSAIC_MAX_SIZE = 1024;
/** Arriving tiles are uploaded together, at most this often. */
const UPLOAD_MS = 60;

export interface TiledImageOptions {
  /** Something drawn changed: render. */
  onChange(): void;
  onError?(message: string): void;
}

/**
 * A tiled image (a Cloud-Optimized GeoTIFF, say) draped on a surface, loaded for the view. Each
 * view picks a level and the tiles under it ({@link planTiles}); they go into one texture
 * ({@link TileMosaic}) on one draped mesh, so tiles meet without seams and a slot shows coarser data
 * until its own tile arrives.
 */
export class TiledImageLayer {
  readonly id: string;
  readonly origin: Vec3;
  private readonly inner: ImageLayer;
  private readonly source: TileSource;
  private readonly toRaster: ToRasterCrs;
  private readonly opts: TiledImageOptions;
  private readonly loader: TileLoader;
  private mosaic: TileMosaic | null = null;
  private visible = false;
  private uploadTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(id: string, origin: Vec3, source: TileSource, toRaster: ToRasterCrs, opts: TiledImageOptions) {
    this.id = id;
    this.origin = origin;
    this.source = source;
    this.toRaster = toRaster;
    this.opts = opts;
    this.inner = new ImageLayer(id, origin);
    this.loader = new TileLoader(source, {
      onTile: (key) => this.tileArrived(key),
      onError: (key, err) => opts.onError?.(`tile ${key.join('/')}: ${err instanceof Error ? err.message : String(err)}`),
    });
  }

  get actors(): vtkActor[] {
    return this.inner.actors;
  }

  /** The current plan, for status and tests. */
  get plan(): TilePlan | null {
    return this.mosaic?.plan ?? null;
  }

  /**
   * Bytes held: the mosaic (texture pixels or values; the GPU holds about as much again, and a mesh
   * by value about 50 bytes a node more) and cached tiles.
   */
  get bytes(): { mosaic: number; tiles: number } {
    const m = this.mosaic;
    return { mosaic: (m?.texture?.rgba.byteLength ?? 0) + (m?.values?.byteLength ?? 0), tiles: this.loader.bytes };
  }

  get pendingTiles(): number {
    return this.loader.pending;
  }

  get triangleCount(): number {
    return this.inner.triangleCount;
  }

  /** The view changed: plan for it, and load what it needs. */
  setView(view: { footprint: Footprint; linearUnitMeters: number } | null): void {
    if (!this.visible || !view) return;
    const plan = planTiles({
      levels: this.source.levels,
      toRaster: this.toRaster,
      footprint: view.footprint,
      linearUnitMeters: view.linearUnitMeters,
      maxTexture: this.byValue ? VALUE_MOSAIC_MAX_SIZE : undefined,
    });
    if (!plan) {
      this.loader.want(this.fallback());
      return;
    }
    const old = this.mosaic?.plan;
    // A plan inside the current mosaic keeps it: small pans do not allocate a new texture.
    const inside = old && old.level === plan.level && old.tx0 <= plan.tx0 && old.tx1 >= plan.tx1 && old.ty0 <= plan.ty0 && old.ty1 >= plan.ty1;
    if (!inside) {
      const mosaic = new TileMosaic(this.source.levels, this.source.bands, this.source.nodata, plan);
      mosaic.fillAll((l, x, y) => this.loader.get(l, x, y));
      this.mosaic = mosaic;
      if (mosaic.values) this.inner.setValues(mosaic.values, mosaic.geometry, this.toRaster);
      else this.inner.setTexture(mosaic.texture!, mosaic.geometry, this.toRaster);
      this.opts.onChange();
    }
    const missing = plan.order.filter(([tx, ty]) => !this.mosaic!.complete(tx, ty)).map(([tx, ty]): TileKey => [plan.level, tx, ty]);
    this.loader.want([...this.fallback(), ...missing]);
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.inner.setVisible(visible);
    // Hidden, it loads nothing more; what it has stays cached.
    if (!visible) this.loader.want([]);
  }

  /** Whether the image is drawn by value, through a colormap: one band, or a value and an alpha. */
  get byValue(): boolean {
    return this.source.bands <= 2;
  }

  setColoring(colormap: ColormapName, range: [number, number]): void {
    this.inner.setColoring(colormap, range);
  }

  setOpacity(opacity: number): void {
    this.inner.setOpacity(opacity);
  }

  setZScale(scale: number): void {
    this.inner.setZScale(scale);
  }

  setDrapeTarget(target: DrapeTarget | null): void {
    this.inner.setDrapeTarget(target);
  }

  dispose(): void {
    if (this.uploadTimer) clearTimeout(this.uploadTimer);
    this.loader.dispose();
    this.inner.dispose();
  }

  /** The coarsest level's tiles, when few: what a slot shows before anything finer arrives. */
  private fallback(): TileKey[] {
    const k = this.source.levels.length - 1;
    const l = this.source.levels[k];
    if (!l) return [];
    const nx = Math.ceil(l.width / l.tileWidth);
    const ny = Math.ceil(l.height / l.tileHeight);
    if (nx * ny > FALLBACK_TILES) return [];
    const keys: TileKey[] = [];
    for (let ty = 0; ty < ny; ty++) for (let tx = 0; tx < nx; tx++) keys.push([k, tx, ty]);
    return keys;
  }

  private tileArrived([level, tx, ty]: TileKey): void {
    const mosaic = this.mosaic;
    if (!mosaic) return;
    const { plan } = mosaic;
    const lookup = (l: number, x: number, y: number) => this.loader.get(l, x, y);
    let changed: boolean;
    if (level === plan.level) {
      if (tx < plan.tx0 || tx > plan.tx1 || ty < plan.ty0 || ty > plan.ty1) return;
      changed = mosaic.fill(tx, ty, lookup);
    } else {
      // A coarser tile can fill any slot still waiting for its own.
      changed = level > plan.level && mosaic.fillAll(lookup);
    }
    if (changed) this.scheduleUpload();
  }

  private scheduleUpload(): void {
    if (this.uploadTimer) return;
    this.uploadTimer = setTimeout(() => {
      this.uploadTimer = null;
      if (this.mosaic?.values) this.inner.valuesChanged();
      else this.inner.textureChanged();
      this.opts.onChange();
    }, UPLOAD_MS);
  }
}
