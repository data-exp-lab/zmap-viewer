import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper';
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData';
import { Resolve } from '@kitware/vtk.js/Rendering/Core/Mapper/CoincidentTopologyHelper';
import type { SceneTransform } from '@data-exp-lab/geo';
import type { Point2 } from '@data-exp-lab/core';
import { hexToRgb } from '@data-exp-lab/layers';
import type { Vec3 } from '@data-exp-lab/core';

/** Longest outline segment, as a fraction of the ring's larger side. */
const MAX_SEGMENT_FRACTION = 1 / 16;

export interface OutlineGeometry {
  /** x, y, z triples relative to `origin`. */
  points: Float32Array;
  /** One closed polyline, in vtk cell format. */
  lines: Uint32Array;
}

const EMPTY: OutlineGeometry = { points: new Float32Array(), lines: new Uint32Array() };

/**
 * Turns an EPSG:3857 ring into a closed polyline in scene coordinates at height `z`. The ring is
 * densified before the transform because the transform is not linear.
 */
export function outlineToScene(
  ring: readonly Point2[],
  transform: Pick<SceneTransform, 'toSceneBatch'>,
  z: number,
  origin: Vec3,
): OutlineGeometry {
  if (ring.length < 3) return EMPTY;
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const maxSegment = size * MAX_SEGMENT_FRACTION;
  if (!(maxSegment > 0)) return EMPTY;

  const px: number[] = [];
  const py: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[(i + 1) % ring.length];
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / maxSegment));
    for (let k = 0; k < n; k++) {
      px.push(x0 + ((x1 - x0) * k) / n);
      py.push(y0 + ((y1 - y0) * k) / n);
    }
  }
  const sx = Float64Array.from(px);
  const sy = Float64Array.from(py);
  transform.toSceneBatch(sx, sy);
  if (!(sx.every(Number.isFinite) && sy.every(Number.isFinite))) return EMPTY;

  const count = sx.length;
  const points = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    points[i * 3] = sx[i] - origin[0];
    points[i * 3 + 1] = sy[i] - origin[1];
    points[i * 3 + 2] = z - origin[2];
  }
  const lines = new Uint32Array(count + 2);
  lines[0] = count + 1;
  for (let i = 0; i < count; i++) lines[i + 1] = i;
  lines[count + 1] = 0;
  return { points, lines };
}

export const DEFAULT_OUTLINE_COLORS: Readonly<Record<string, string>> = {
  'isgs-statewide-dem': '#ff9f1c',
  'usgs-3dep-lidar': '#2ec4b6',
};
const FALLBACK_COLOR = '#ffd166';

/** One closed outline on a horizontal plane. */
export class FetchOutlineLayer {
  readonly actor: vtkActor;
  private readonly polyData = vtkPolyData.newInstance();
  private readonly mapper = vtkMapper.newInstance({ scalarVisibility: false });
  private visible = false;
  private hasOutline = false;

  readonly id: string;
  readonly origin: Vec3;

  constructor(id: string, origin: Vec3 = [0, 0, 0]) {
    this.id = id;
    this.origin = origin;
    this.mapper.setInputData(this.polyData);
    this.mapper.setResolveCoincidentTopology(Resolve.PolygonOffset);
    this.mapper.setRelativeCoincidentTopologyLineOffsetParameters(0, -4);
    this.actor = vtkActor.newInstance();
    // Not data: picks go through it.
    this.actor.setPickable(false);
    this.actor.setMapper(this.mapper);
    this.actor.setPosition(...origin);
    const property = this.actor.getProperty();
    property.setLighting(false);
    property.setLineWidth(2);
    this.setColor(DEFAULT_OUTLINE_COLORS[id] ?? FALLBACK_COLOR);
    this.actor.setVisibility(false);
  }

  /** `geometry` null clears the outline. */
  setOutline(geometry: OutlineGeometry | null): void {
    const { points, lines } = geometry ?? EMPTY;
    this.hasOutline = points.length > 0;
    this.polyData.getPoints().setData(points, 3);
    this.polyData.getLines().setData(lines);
    this.polyData.modified();
    this.updateVisibility();
  }

  setColor(hex: string): void {
    this.actor.getProperty().setColor(...hexToRgb(hex));
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.updateVisibility();
  }

  setZScale(scale: number): void {
    const [ox, oy, oz] = this.origin;
    this.actor.setScale(1, 1, scale);
    this.actor.setPosition(ox, oy, oz * scale);
  }

  dispose(): void {
    this.actor.delete();
    this.mapper.delete();
    this.polyData.delete();
  }

  private updateVisibility(): void {
    this.actor.setVisibility(this.visible && this.hasOutline);
  }
}
