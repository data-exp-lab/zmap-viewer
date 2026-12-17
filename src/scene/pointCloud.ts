import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper';
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray';
import type { vtkColorTransferFunction } from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import { applyColormap, applyElevationRange, buildElevationLut, type ColormapName } from './colorMap';
import type { Bounds, SceneLayer, Vec3 } from './layers';

export interface PointCloudData {
  /** xyz triples with `origin` already subtracted. */
  positions: Float32Array;
  origin: Vec3;
  /** z of each point in feet, unscaled. */
  elevations: Float32Array;
}

/** Linearly interpolated percentiles of the finite values, in the order asked, or null if there are none. */
export function percentiles(values: Float32Array, ps: readonly number[]): number[] | null {
  const sorted = values.filter((v) => Number.isFinite(v)).sort();
  if (sorted.length === 0) return null;
  return ps.map((p) => {
    const pos = (p / 100) * (sorted.length - 1);
    const i = Math.floor(pos);
    const next = Math.min(i + 1, sorted.length - 1);
    return sorted[i] + (pos - i) * (sorted[next] - sorted[i]);
  });
}

/** Linearly interpolated percentiles of the finite values, or null if there are none. */
export function percentileRange(
  values: Float32Array,
  low = 2,
  high = 98,
): [number, number] | null {
  const r = percentiles(values, [low, high]);
  return r && [r[0], r[1]];
}

/** Percentile of the elevations taken as the top of a point cloud, so stray spikes are left out. */
export const TOP_PERCENTILE = 99.9;

/** Bounds of the finite points; inverted infinities when there are none. */
export function pointBounds(positions: Float32Array): Bounds {
  const b: Bounds = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
  for (let k = 0; k + 2 < positions.length; k += 3) {
    const x = positions[k];
    const y = positions[k + 1];
    const z = positions[k + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    if (x < b[0]) b[0] = x;
    if (x > b[1]) b[1] = x;
    if (y < b[2]) b[2] = y;
    if (y > b[3]) b[3] = y;
    if (z < b[4]) b[4] = z;
    if (z > b[5]) b[5] = z;
  }
  return b;
}

/** One single-point vertex cell per point, in vtk's [size, id, ...] layout. */
export function vertexCells(count: number): Uint32Array {
  const cells = new Uint32Array(2 * count);
  for (let i = 0; i < count; i++) {
    cells[2 * i] = 1;
    cells[2 * i + 1] = i;
  }
  return cells;
}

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
