import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper';
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray';
import type { vtkColorTransferFunction } from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import { ColorMode } from '@kitware/vtk.js/Rendering/Core/Mapper/Constants';
import type { Column } from '@data-exp-lab/tables';
import { categoryColors, MISSING_COLOR } from '../categories.ts';
import { hexToRgb } from '../color.ts';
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
  private elevationScalars: Float32Array = new Float32Array(0);
  private channels: readonly Column[] = [];
  private colorBy: { name: string | null; range: [number, number] | null } = { name: null, range: null };
  /** The channel the points are colored by now, with the range its colormap spans (numbers only). */
  private shown: { column: Column; range: [number, number] | null } | null = null;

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

  /** The range the colors span: a numeric channel's, else the shared elevation range if set, else `elevationRange`. Null for categories. */
  get colorRange(): [number, number] | null {
    if (this.shown) return this.shown.range;
    return this.sharedRange ?? this.currentRange;
  }

  /** The channel the points are colored by, or null for their elevation (also when the named channel is missing). */
  get coloredBy(): Column | null {
    return this.shown?.column ?? null;
  }

  /**
   * Colors the points by the channel `name` of their data, or by elevation when null. A numeric
   * channel's colormap spans `range`, or its 2nd to 98th percentile when that is null; categories
   * get the category colors. Applies again whenever the data changes.
   */
  setColorBy(name: string | null, range: [number, number] | null = null): void {
    this.colorBy = { name, range: range && [...range] };
    this.applyColoring();
  }

  /** Elevation colors span `range` instead of this layer's own `elevationRange`; null goes back to that. */
  setColorRange(range: [number, number] | null): void {
    this.sharedRange = range && [...range];
    this.applyColorRange();
  }

  setColormap(name: ColormapName): void {
    applyColormap(this.lut, name);
  }

  /** Replaces the current points. The arrays are used as they are, not copied. */
  setData({ positions, origin, elevations, channels = [] }: PointCloudData): void {
    if (positions.length !== 3 * elevations.length) {
      throw new Error(
        `Point cloud has ${positions.length} position values for ${elevations.length} elevations`,
      );
    }
    this.polyData.getPoints().setData(positions, 3);
    for (const c of channels) {
      const n = c.type === 'number' ? c.values.length : c.codes.length;
      if (n !== elevations.length) throw new Error(`Point cloud channel ${c.name} has ${n} values for ${elevations.length} points`);
    }
    this.polyData.getVerts().setData(vertexCells(elevations.length));
    this.elevationScalars = elevations;
    this.channels = channels;

    this.currentOrigin = [...origin];
    this.currentBounds = pointBounds(positions);
    const p = percentiles(elevations, [2, 98, TOP_PERCENTILE]);
    this.currentRange = p && [p[0], p[1]];
    this.currentTop = p && p[2];
    this.applyColoring();
    this.setZScale(this.zScale);
  }

  private applyColoring(): void {
    const column = this.colorBy.name === null ? undefined : this.channels.find((c) => c.name === this.colorBy.name);
    const pointData = this.polyData.getPointData();
    if (!column) {
      this.shown = null;
      pointData.setScalars(vtkDataArray.newInstance({ name: 'elevation', numberOfComponents: 1, values: this.elevationScalars }));
      this.mapper.setColorMode(ColorMode.MAP_SCALARS);
    } else if (column.type === 'number') {
      const values = Float32Array.from(column.values);
      const own = percentiles(values, [2, 98]);
      this.shown = { column, range: this.colorBy.range ?? (own && [own[0], own[1]]) };
      pointData.setScalars(vtkDataArray.newInstance({ name: column.name, numberOfComponents: 1, values }));
      this.mapper.setColorMode(ColorMode.MAP_SCALARS);
    } else {
      this.shown = { column, range: null };
      const colors = categoryColors(column.categories);
      const toBytes = (hex: string): number[] => hexToRgb(hex).map((v) => Math.round(v * 255));
      const rgb = column.categories.map((c) => toBytes(colors.get(c) ?? MISSING_COLOR));
      const missing = toBytes(MISSING_COLOR);
      const out = new Uint8Array(3 * column.codes.length);
      column.codes.forEach((code, k) => out.set(code >= 0 ? rgb[code] : missing, 3 * k));
      pointData.setScalars(vtkDataArray.newInstance({ name: column.name, numberOfComponents: 3, values: out }));
      this.mapper.setColorMode(ColorMode.DIRECT_SCALARS);
    }
    this.polyData.modified();
    this.applyColorRange();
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
