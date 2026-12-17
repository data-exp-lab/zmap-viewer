import type { TileData, TileLevel } from '../geo/geotiff';
import type { GeoRaster } from '../geo/raster';
import type { ImageTexture } from './imageDrape';
import type { TilePlan } from './tilePlan';

/** Looks up a loaded tile. */
export type TileLookup = (level: number, tx: number, ty: number) => TileData | undefined;

/** Where a mosaic lies, as a raster's geometry: what drapeImage needs. */
export type MosaicGeometry = Pick<GeoRaster, 'width' | 'height' | 'transform'>;

/**
 * The tiles of one plan as one texture, with the one-pixel transparent border `drapeImage` expects.
 * A slot shows its own tile once loaded and, until then, the finest coarser level that has its
 * pixels, so the view is never blank where something coarser is known.
 */
export class TileMosaic {
  readonly plan: TilePlan;
  readonly geometry: MosaicGeometry;
  readonly texture: ImageTexture;
  private readonly levels: readonly TileLevel[];
  private readonly bands: number;
  private readonly nodata: number | null;
  /** Mosaic pixel (0, 0) in the plan level's pixels. */
  private readonly px0: number;
  private readonly py0: number;
  /** By slot, the level shown there: the plan's level when its tile is in, -1 for none. */
  private readonly shown: Int32Array;

  constructor(levels: readonly TileLevel[], bands: number, nodata: number | null, plan: TilePlan) {
    this.levels = levels;
    this.bands = bands;
    this.nodata = nodata;
    this.plan = plan;
    const l = levels[plan.level];
    this.px0 = plan.tx0 * l.tileWidth;
    this.py0 = plan.ty0 * l.tileHeight;
    const width = Math.min(l.width, (plan.tx1 + 1) * l.tileWidth) - this.px0;
    const height = Math.min(l.height, (plan.ty1 + 1) * l.tileHeight) - this.py0;
    const t = l.transform;
    this.geometry = {
      width,
      height,
      transform: { ...t, x0: t.x0 + this.px0 * t.a + this.py0 * t.b, y0: t.y0 + this.px0 * t.d + this.py0 * t.e },
    };
    this.texture = { width: width + 2, height: height + 2, rgba: new Uint8Array((width + 2) * (height + 2) * 4) };
    this.shown = new Int32Array((plan.tx1 - plan.tx0 + 1) * (plan.ty1 - plan.ty0 + 1)).fill(-1);
  }

  /** Whether slot (tx, ty) shows its own tile. */
  complete(tx: number, ty: number): boolean {
    return this.shown[this.slot(tx, ty)] === this.plan.level;
  }

  /** Fills every slot from what is loaded; returns whether anything changed. */
  fillAll(lookup: TileLookup): boolean {
    let changed = false;
    for (let ty = this.plan.ty0; ty <= this.plan.ty1; ty++) {
      for (let tx = this.plan.tx0; tx <= this.plan.tx1; tx++) changed = this.fill(tx, ty, lookup) || changed;
    }
    return changed;
  }

  /** Fills slot (tx, ty) from the finest loaded level that covers it, if finer than what it shows. */
  fill(tx: number, ty: number, lookup: TileLookup): boolean {
    const slot = this.slot(tx, ty);
    const shown = this.shown[slot];
    const { level } = this.plan;
    const l = this.levels[level];
    const x0 = tx * l.tileWidth;
    const y0 = ty * l.tileHeight;
    const x1 = Math.min(x0 + l.tileWidth, l.width);
    const y1 = Math.min(y0 + l.tileHeight, l.height);
    // Levels finer than what the slot shows, finest first.
    const top = shown < 0 ? this.levels.length - 1 : shown - 1;
    for (let k = level; k <= top; k++) {
      const src = this.levels[k];
      const fx = src.width / l.width;
      const fy = src.height / l.height;
      // The source tiles under this slot, sampled as its pixels are below; all must be loaded.
      const sampleX = (x: number): number => Math.min(src.width - 1, Math.floor((x + 0.5) * fx));
      const sampleY = (y: number): number => Math.min(src.height - 1, Math.floor((y + 0.5) * fy));
      const stx0 = Math.floor(sampleX(x0) / src.tileWidth);
      const stx1 = Math.floor(sampleX(x1 - 1) / src.tileWidth);
      const sty0 = Math.floor(sampleY(y0) / src.tileHeight);
      const sty1 = Math.floor(sampleY(y1 - 1) / src.tileHeight);
      const tiles: TileData[] = [];
      let all = true;
      for (let sy = sty0; sy <= sty1 && all; sy++) {
        for (let sx = stx0; sx <= stx1 && all; sx++) {
          const t = lookup(k, sx, sy);
          if (t) tiles.push(t);
          else all = false;
        }
      }
      if (!all) continue;
      const across = stx1 - stx0 + 1;
      for (let y = y0; y < y1; y++) {
        const sy = sampleY(y);
        const ty2 = Math.floor(sy / src.tileHeight) - sty0;
        const ry = sy - (ty2 + sty0) * src.tileHeight;
        // Texture rows run bottom up, under a one-pixel border.
        const row = this.texture.height - 2 - (y - this.py0);
        for (let x = x0; x < x1; x++) {
          const sx = sampleX(x);
          const tx2 = Math.floor(sx / src.tileWidth) - stx0;
          const t = tiles[ty2 * across + tx2];
          const p = (ry * t.width + (sx - (tx2 + stx0) * src.tileWidth)) * this.bands;
          this.writePixel(t.data, p, (row * this.texture.width + (x - this.px0) + 1) * 4);
        }
      }
      this.shown[slot] = k;
      return true;
    }
    return false;
  }

  private slot(tx: number, ty: number): number {
    return (ty - this.plan.ty0) * (this.plan.tx1 - this.plan.tx0 + 1) + (tx - this.plan.tx0);
  }

  /** 1 band is gray, 2 gray and alpha, 3 RGB, 4 RGBA; a pixel with a band at the nodata value is clear. */
  private writePixel(data: Uint8Array, p: number, o: number): void {
    const out = this.texture.rgba;
    const n = this.bands;
    if (this.nodata !== null) {
      for (let b = 0; b < n; b++) {
        if (data[p + b] === this.nodata) {
          out[o + 3] = 0;
          return;
        }
      }
    }
    const gray = n <= 2;
    out[o] = data[p];
    out[o + 1] = gray ? data[p] : data[p + 1];
    out[o + 2] = gray ? data[p] : data[p + 2];
    out[o + 3] = n === 2 ? data[p + 1] : n === 4 ? data[p + 3] : 255;
  }
}
