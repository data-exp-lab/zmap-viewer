import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper';
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray';
import type { vtkColorTransferFunction } from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import vtkPolyDataNormals, {
  type vtkPolyDataNormals as vtkPolyDataNormalsFilter,
} from '@kitware/vtk.js/Filters/Core/PolyDataNormals';
import type { Surface } from '../data/dataset';

export type Vec3 = [number, number, number];
export type Bounds = [number, number, number, number, number, number];

export interface SceneLayer {
  readonly id: string;
  readonly label: string;
  readonly actors: vtkActor[];
  setVisible(visible: boolean): void;
  setOpacity(opacity: number): void;
  setZScale(scale: number): void;
  /** Color by elevation through `lut`, or by the layer's own color when null. */
  setElevationColoring(lut: vtkColorTransferFunction | null): void;
  dispose(): void;
}

export interface SurfaceLayerOptions {
  /** Subtracted from every point; lets large-coordinate layers stay float32-precise. */
  origin?: Vec3;
}

export function hexToRgb(hex: string): Vec3 {
  const v = parseInt(hex.replace('#', ''), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

export class SurfaceLayer implements SceneLayer {
  readonly id: string;
  readonly label: string;
  readonly color: string;
  readonly actors: vtkActor[];
  readonly origin: Vec3;
  /** Bounds of the finite nodes, in unscaled scene coordinates. */
  readonly dataBounds: Bounds;

  private readonly polyData: vtkPolyData;
  private readonly normals: vtkPolyDataNormalsFilter;
  private readonly mapper: vtkMapper;
  private readonly actor: vtkActor;

  constructor(entry: Surface, options: SurfaceLayerOptions = {}) {
    const { nx, ny, xmin, ymin, dx, dy, values } = entry.grid;
    this.id = entry.id;
    this.label = entry.label;
    this.color = entry.color;
    this.origin = options.origin ?? [0, 0, 0];
    const [ox, oy, oz] = this.origin;

    // Empty nodes keep their slot (so cell indices stay simple) but sit at zmin and are never
    // referenced by a cell, so NaN never reaches bounds or normals.
    const placeholderZ = entry.zmin;
    const points = new Float32Array(nx * ny * 3);
    const scalars = new Float32Array(nx * ny);
    const bounds: Bounds = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
    for (let j = 0; j < ny; j++) {
      const y = ymin + j * dy - oy;
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        const x = xmin + i * dx - ox;
        const v = values[k];
        const finite = Number.isFinite(v);
        const z = (finite ? v : placeholderZ) - oz;
        points[3 * k] = x;
        points[3 * k + 1] = y;
        points[3 * k + 2] = z;
        scalars[k] = finite ? v : placeholderZ;
        if (finite) {
          if (x < bounds[0]) bounds[0] = x;
          if (x > bounds[1]) bounds[1] = x;
          if (y < bounds[2]) bounds[2] = y;
          if (y > bounds[3]) bounds[3] = y;
          if (z < bounds[4]) bounds[4] = z;
          if (z > bounds[5]) bounds[5] = z;
        }
      }
    }
    this.dataBounds = bounds;

    const cells: number[] = [];
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const a = j * nx + i;
        const b = a + 1;
        const d = a + nx;
        const c = d + 1;
        if (
          Number.isFinite(values[a]) &&
          Number.isFinite(values[b]) &&
          Number.isFinite(values[c]) &&
          Number.isFinite(values[d])
        ) {
          cells.push(3, a, b, c, 3, a, c, d);
        }
      }
    }

    this.polyData = vtkPolyData.newInstance();
    this.polyData.getPoints().setData(points, 3);
    this.polyData.getPolys().setData(Uint32Array.from(cells));
    this.polyData.getPointData().setScalars(
      vtkDataArray.newInstance({ name: 'elevation', numberOfComponents: 1, values: scalars }),
    );

    this.normals = vtkPolyDataNormals.newInstance();
    this.normals.setInputData(this.polyData);

    this.mapper = vtkMapper.newInstance({ scalarVisibility: false });
    this.mapper.setInputConnection(this.normals.getOutputPort());

    this.actor = vtkActor.newInstance();
    this.actor.setMapper(this.mapper);
    this.actor.setPosition(ox, oy, oz);
    const property = this.actor.getProperty();
    property.setColor(...hexToRgb(entry.color));
    property.setAmbient(0.15);
    property.setDiffuse(0.85);

    this.actors = [this.actor];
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

  setElevationColoring(lut: vtkColorTransferFunction | null): void {
    if (lut) {
      this.mapper.setLookupTable(lut);
      this.mapper.setUseLookupTableScalarRange(true);
      this.mapper.setScalarVisibility(true);
    } else {
      this.mapper.setScalarVisibility(false);
    }
  }

  /** The corners of drawn triangle `cell` (a cell id, as vtk.js's selector reports it), in scene coordinates. */
  cellTriangle(cell: number): [Vec3, Vec3, Vec3] | null {
    const polys = this.polyData.getPolys().getData();
    const points = this.polyData.getPoints().getData();
    // Every cell is a triangle: [3, a, b, c].
    const at = 4 * cell;
    if (!Number.isInteger(cell) || cell < 0 || at + 3 >= polys.length) return null;
    const [ox, oy, oz] = this.origin;
    const corner = (k: number): Vec3 => [points[3 * k] + ox, points[3 * k + 1] + oy, points[3 * k + 2] + oz];
    return [corner(polys[at + 1]), corner(polys[at + 2]), corner(polys[at + 3])];
  }

  dispose(): void {
    this.actor.delete();
    this.mapper.delete();
    this.normals.delete();
    this.polyData.delete();
  }
}
