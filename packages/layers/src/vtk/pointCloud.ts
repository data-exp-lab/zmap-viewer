import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper';
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray';
import type { vtkColorTransferFunction } from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import type { ColormapName } from '../colormaps.ts';
import { percentiles, pointBounds, TOP_PERCENTILE, vertexCells, type PointCloudData } from '../points.ts';
import { applyColormap, applyElevationRange, buildElevationLut } from './colorMap.ts';
import type { Bounds, SceneLayer, Vec3 } from './surface.ts';

export class PointCloudLayer implements SceneLayer {
  readonly id: string;
  readonly label: string;
  readonly actors: vtkActor[];
  /** This layer's own color scale, for legends. */
  readonly lut: vtkColorTransferFunction;

  private readonly polyData: vtkPolyData;
  private readonly mapper: vtkMapper;
  private readonly actor: vtkActor;
  private currentOrigin: Vec3 = [0, 0, 0];
  private currentBounds: Bounds = pointBounds(new Float32Array(0));
  private currentRange: [number, number] | null = null;
  private currentTop: number | null = null;
  private sharedRange: [number, number] | null = null;
  private zScale = 1;

  constructor(id: string, label: string) {
    this.id = id;
    this.label = label;

    this.polyData = vtkPolyData.newInstance();
    this.lut = buildElevationLut(0, 1);

    this.mapper = vtkMapper.newInstance();
    this.mapper.setInputData(this.polyData);
    this.mapper.setLookupTable(this.lut);
    this.mapper.setUseLookupTableScalarRange(true);
    this.mapper.setScalarVisibility(true);

    this.actor = vtkActor.newInstance();
    this.actor.setMapper(this.mapper);
    this.actors = [this.actor];

    this.clear();
  }

  get origin(): Vec3 {
    return this.currentOrigin;
  }

  /** Bounds of the finite points, in unscaled coordinates relative to `origin`. */
  get dataBounds(): Bounds {
    return this.currentBounds;
  }

  /** 2nd to 98th percentile of the elevations, or null while there are none. */
  get elevationRange(): [number, number] | null {
    return this.currentRange;
  }

  /** {@link TOP_PERCENTILE} of the elevations, or null while there are none. Unlike `dataBounds`, it ignores stray spikes. */
  get top(): number | null {
    return this.currentTop;
  }

  /** The range the colors span: the shared one if set, else `elevationRange`. */
  get colorRange(): [number, number] | null {
    return this.sharedRange ?? this.currentRange;
  }

  /** Colors span `range` instead of this layer's own `elevationRange`; null goes back to that. */
  setColorRange(range: [number, number] | null): void {
    this.sharedRange = range && [...range];
    this.applyColorRange();
  }

  setColormap(name: ColormapName): void {
    applyColormap(this.lut, name);
  }

  /** Replaces the current points. The arrays are used as they are, not copied. */
  setData({ positions, origin, elevations }: PointCloudData): void {
    if (positions.length !== 3 * elevations.length) {
      throw new Error(
        `Point cloud has ${positions.length} position values for ${elevations.length} elevations`,
      );
    }
    this.polyData.getPoints().setData(positions, 3);
    this.polyData.getVerts().setData(vertexCells(elevations.length));
    this.polyData.getPointData().setScalars(
      vtkDataArray.newInstance({ name: 'elevation', numberOfComponents: 1, values: elevations }),
    );
    this.polyData.modified();

    this.currentOrigin = [...origin];
    this.currentBounds = pointBounds(positions);
    const p = percentiles(elevations, [2, 98, TOP_PERCENTILE]);
    this.currentRange = p && [p[0], p[1]];
    this.currentTop = p && p[2];
    this.applyColorRange();
    this.setZScale(this.zScale);
  }

  private applyColorRange(): void {
    const range = this.colorRange;
    if (!range) return;
    const [lo, hi] = range;
    // A zero-width mapping range cannot be sampled.
    applyElevationRange(this.lut, lo, hi > lo ? hi : lo + 1);
  }

  clear(): void {
    this.setData({
      positions: new Float32Array(0),
      origin: [0, 0, 0],
      elevations: new Float32Array(0),
    });
  }

  setPointSize(px: number): void {
    this.actor.getProperty().setPointSize(px);
  }

  setVisible(visible: boolean): void {
    this.actor.setVisibility(visible);
  }

  setOpacity(opacity: number): void {
    this.actor.getProperty().setOpacity(opacity);
  }

  setZScale(scale: number): void {
    this.zScale = scale;
    const [ox, oy, oz] = this.currentOrigin;
    this.actor.setScale(1, 1, scale);
    this.actor.setPosition(ox, oy, oz * scale);
  }

  /** No-op: a point cloud always colors by its own elevation scale. */
  setElevationColoring(): void {}

  /** Point `index` (a vertex cell id, as vtk.js's selector reports it; one vertex per point) in scene coordinates. */
  pointAt(index: number): Vec3 | null {
    const p = this.polyData.getPoints().getData();
    if (!Number.isInteger(index) || index < 0 || 3 * index + 2 >= p.length) return null;
    const [ox, oy, oz] = this.currentOrigin;
    return [p[3 * index] + ox, p[3 * index + 1] + oy, p[3 * index + 2] + oz];
  }

  dispose(): void {
    this.actor.delete();
    this.mapper.delete();
    this.polyData.delete();
    this.lut.delete();
  }
}
