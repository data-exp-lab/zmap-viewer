import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper';
import vtkTexture from '@kitware/vtk.js/Rendering/Core/Texture';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray';
import vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData';
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData';
import { Resolve } from '@kitware/vtk.js/Rendering/Core/Mapper/CoincidentTopologyHelper';
import type { ColormapName } from '../model/colormaps';
import type { GeoRaster, ToRasterCrs } from '../geo/raster';
import type { DrapeTarget } from './boundaries/drape';
import { applyImageLut, buildImageLut } from './colorMap';
import { drapeImage, MAX_VALUE_NODES, rasterTexture, rasterValues, sampleValues, type ImageTexture } from './imageDrape';
import type { Vec3 } from './layers';

type Geometry = Pick<GeoRaster, 'width' | 'height' | 'transform'>;

/**
 * One geo-registered image draped on one surface (or the flat plane): a copy of the surface's mesh
 * under the image. A colour image is a texture on that mesh, so it must fit one texture; tiled
 * images ({@link TiledImageLayer}) give it one texture per view. The texture is resizable: a new
 * size reallocates its GPU storage rather than failing on storage fixed at the first size.
 *
 * A one-band image (or a value and an alpha) is drawn by value instead, as surfaces are: the mesh
 * has about a node per pixel (at most {@link MAX_VALUE_NODES}), each holding the value under it,
 * and vtk.js colours them through a lookup table, so a new colormap or range is only a new table.
 */
export class ImageLayer {
  readonly id: string;
  readonly actors: vtkActor[];
  readonly origin: Vec3;

  private readonly polyData = vtkPolyData.newInstance();
  private readonly mapper = vtkMapper.newInstance({ scalarVisibility: false });
  private readonly actor = vtkActor.newInstance();
  private readonly texture = vtkTexture.newInstance({ interpolate: true, edgeClamp: true, resizable: true });
  private readonly image = vtkImageData.newInstance();
  private raster: Geometry | null = null;
  private toRaster: ToRasterCrs | null = null;
  private target: DrapeTarget | null = null;
  /** Drawn by value: the image's values, top row first, and the mesh nodes' texture coordinates. */
  private values: Float32Array | null = null;
  private tcoords: Float32Array<ArrayBufferLike> = new Float32Array();
  private readonly lut = buildImageLut('Grayscale', [0, 1]);

  constructor(id: string, origin: Vec3) {
    this.id = id;
    this.origin = origin;
    this.mapper.setInputData(this.polyData);
    // Pulls the image toward the camera in depth-buffer units, so it sits on the surface it copies.
    this.mapper.setResolveCoincidentTopology(Resolve.PolygonOffset);
    this.mapper.setRelativeCoincidentTopologyPolygonOffsetParameters(-1, -4);
    this.actor.setMapper(this.mapper);
    this.actor.addTexture(this.texture);
    this.actor.setPosition(...origin);
    // The image's own colors, unshaded.
    this.actor.getProperty().setLighting(false);
    // The texture's border and empty pixels are transparent.
    this.actor.setForceTranslucent(true);
    // Not picked: picks go through to the surface underneath.
    this.actor.setPickable(false);
    this.actor.setVisibility(false);
    this.actors = [this.actor];
  }

  /** Triangles drawn: 0 until there is an image and a target, or when they do not overlap. */
  get triangleCount(): number {
    return this.polyData.getPolys().getNumberOfCells();
  }

  /** `toRaster` takes scene x/y into the raster's CRS. One or two bands are drawn by value. */
  setImage(raster: GeoRaster, toRaster: ToRasterCrs): void {
    if (raster.bands.length <= 2) this.setValues(rasterValues(raster), raster, toRaster);
    else this.setTexture(rasterTexture(raster), raster, toRaster);
  }

  /** Whether the image is drawn by value, through a colormap. */
  get byValue(): boolean {
    return this.values !== null;
  }

  /**
   * Values made elsewhere (a tile mosaic, say), `geometry.width × height`, top row first, NaN where
   * empty. The mesh is rebuilt only when the geometry or mapping change.
   */
  setValues(values: Float32Array, geometry: Geometry, toRaster: ToRasterCrs): void {
    const wasValues = this.values !== null;
    this.values = values;
    if (!wasValues) {
      this.actor.removeAllTextures();
      this.mapper.setLookupTable(this.lut);
      this.mapper.setUseLookupTableScalarRange(true);
      this.mapper.setInterpolateScalarsBeforeMapping(true);
      this.mapper.setScalarVisibility(true);
    }
    if (!this.place(geometry, toRaster) && wasValues) this.valuesChanged();
    else if (wasValues) return;
    else this.rebuild();
  }

  /** The values were changed in place: sample them again; the mesh stays. */
  valuesChanged(): void {
    const scalars = this.polyData.getPointData().getScalars();
    if (!this.values || !this.raster || !scalars) return;
    sampleValues(this.tcoords, this.raster.width, this.raster.height, this.values, scalars.getData() as Float32Array);
    scalars.modified();
    this.polyData.modified();
  }

  /** The colormap and range values are drawn with. */
  setColoring(colormap: ColormapName, range: [number, number]): void {
    applyImageLut(this.lut, colormap, range);
    this.mapper.modified();
  }

  /**
   * A texture made elsewhere (a tile mosaic, say), bordered as {@link rasterTexture} makes them,
   * lying where `geometry` says. The mesh is rebuilt only when the geometry or mapping change.
   */
  setTexture(t: ImageTexture, geometry: Geometry, toRaster: ToRasterCrs): void {
    const wasValues = this.values !== null;
    if (wasValues) {
      this.values = null;
      this.mapper.setScalarVisibility(false);
      this.actor.addTexture(this.texture);
    }
    this.image.setDimensions(t.width, t.height, 1);
    this.image.getPointData().setScalars(vtkDataArray.newInstance({ name: 'rgba', numberOfComponents: 4, values: t.rgba }));
    this.image.modified();
    this.texture.setInputData(this.image);
    this.texture.modified();
    if (this.place(geometry, toRaster) || wasValues) this.rebuild();
  }

  /** Records where the image lies; whether that changed. */
  private place(geometry: Geometry, toRaster: ToRasterCrs): boolean {
    const g = this.raster;
    const same =
      g !== null &&
      this.toRaster === toRaster &&
      g.width === geometry.width &&
      g.height === geometry.height &&
      JSON.stringify(g.transform) === JSON.stringify(geometry.transform);
    this.raster = { width: geometry.width, height: geometry.height, transform: geometry.transform };
    this.toRaster = toRaster;
    return !same;
  }

  /** The texture's pixels were changed in place: upload them again. */
  textureChanged(): void {
    this.image.getPointData().getScalars().modified();
    this.image.modified();
    this.texture.modified();
  }

  setDrapeTarget(target: DrapeTarget | null): void {
    if (target === this.target) return;
    this.target = target;
    this.rebuild();
  }

  setVisible(visible: boolean): void {
    this.actor.setVisibility(visible);
  }

  setOpacity(opacity: number): void {
    this.actor.getProperty().setOpacity(opacity);
  }

  setZScale(scale: number): void {
    const [ox, oy, oz] = this.origin;
    this.actor.setScale(1, 1, scale);
    this.actor.setPosition(ox, oy, oz * scale);
  }

  dispose(): void {
    // Deleting the texture frees its GPU copy when the render window next releases resources.
    this.actor.removeAllTextures();
    this.texture.delete();
    this.image.delete();
    this.lut.delete();
    this.actor.delete();
    this.mapper.delete();
    this.polyData.delete();
  }

  private rebuild(): void {
    const r = this.raster;
    // By value, about a node per pixel; a texture needs only enough nodes to follow the surface.
    const opts = this.values && r ? { origin: this.origin, minCells: Math.max(r.width, r.height), maxNodes: MAX_VALUE_NODES } : { origin: this.origin };
    const mesh =
      this.target && r && this.toRaster
        ? drapeImage(this.target.grid, r, this.toRaster, opts)
        : { points: new Float32Array(), tcoords: new Float32Array(), polys: new Uint32Array() };
    this.polyData.getPoints().setData(mesh.points, 3);
    this.polyData.getPolys().setData(mesh.polys);
    const pd = this.polyData.getPointData();
    if (this.values && r) {
      this.tcoords = mesh.tcoords;
      pd.setTCoords(null as unknown as vtkDataArray);
      pd.removeArray('tcoords');
      pd.setScalars(vtkDataArray.newInstance({ name: 'value', numberOfComponents: 1, values: sampleValues(mesh.tcoords, r.width, r.height, this.values) }));
    } else {
      this.tcoords = new Float32Array();
      pd.setScalars(null as unknown as vtkDataArray);
      pd.removeArray('value');
      pd.setTCoords(vtkDataArray.newInstance({ name: 'tcoords', numberOfComponents: 2, values: mesh.tcoords }));
    }
    this.polyData.modified();
  }
}
