import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper';
import vtkTexture from '@kitware/vtk.js/Rendering/Core/Texture';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray';
import vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData';
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData';
import { Resolve } from '@kitware/vtk.js/Rendering/Core/Mapper/CoincidentTopologyHelper';
import type { GeoRaster, ToRasterCrs } from '../geo/raster';
import type { DrapeTarget } from './boundaries/drape';
import { drapeImage, rasterTexture, type ImageTexture } from './imageDrape';
import type { Vec3 } from './layers';

/**
 * One geo-registered image draped on one surface: a copy of the surface's mesh under the image,
 * with texture coordinates into it. The image is one texture, so it must fit one; tiled images
 * ({@link TiledImageLayer}) give it one texture per view. The texture is resizable: a new size
 * reallocates its GPU storage rather than failing on storage fixed at the first size.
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
  private raster: Pick<GeoRaster, 'width' | 'height' | 'transform'> | null = null;
  private toRaster: ToRasterCrs | null = null;
  private target: DrapeTarget | null = null;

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

  /** `toRaster` takes scene x/y into the raster's CRS. */
  setImage(raster: GeoRaster, toRaster: ToRasterCrs): void {
    this.setTexture(rasterTexture(raster), raster, toRaster);
  }

  /**
   * A texture made elsewhere (a tile mosaic, say), bordered as {@link rasterTexture} makes them,
   * lying where `geometry` says. The mesh is rebuilt only when the geometry or mapping change.
   */
  setTexture(t: ImageTexture, geometry: Pick<GeoRaster, 'width' | 'height' | 'transform'>, toRaster: ToRasterCrs): void {
    this.image.setDimensions(t.width, t.height, 1);
    this.image.getPointData().setScalars(vtkDataArray.newInstance({ name: 'rgba', numberOfComponents: 4, values: t.rgba }));
    this.image.modified();
    this.texture.setInputData(this.image);
    this.texture.modified();
    const g = this.raster;
    const same =
      g !== null &&
      this.toRaster === toRaster &&
      g.width === geometry.width &&
      g.height === geometry.height &&
      JSON.stringify(g.transform) === JSON.stringify(geometry.transform);
    this.raster = { width: geometry.width, height: geometry.height, transform: geometry.transform };
    this.toRaster = toRaster;
    if (!same) this.rebuild();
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
    this.actor.delete();
    this.mapper.delete();
    this.polyData.delete();
  }

  private rebuild(): void {
    const mesh =
      this.target && this.raster && this.toRaster
        ? drapeImage(this.target.grid, this.raster, this.toRaster, { origin: this.origin })
        : { points: new Float32Array(), tcoords: new Float32Array(), polys: new Uint32Array() };
    this.polyData.getPoints().setData(mesh.points, 3);
    this.polyData.getPolys().setData(mesh.polys);
    this.polyData.getPointData().setTCoords(vtkDataArray.newInstance({ name: 'tcoords', numberOfComponents: 2, values: mesh.tcoords }));
    this.polyData.modified();
  }
}
