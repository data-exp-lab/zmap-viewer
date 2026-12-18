import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper';
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData';
import { Resolve } from '@kitware/vtk.js/Rendering/Core/Mapper/CoincidentTopologyHelper';
import { drapeLines, type DrapeTarget, type Line2 } from '../drape.ts';
import type { Vec3 } from '@data-exp-lab/core';
import { hexToRgb } from '../color.ts';

export interface LineStyle {
  /** `#rrggbb` */
  color: string;
  /** Pixels. */
  width: number;
}

/**
 * One set of lines (scene x/y) draped on one surface: the boundary lines, or any lines layer. The
 * drape follows the surface's triangles, so the lines lie on it as drawn.
 */
export class LineLayer {
  readonly id: string;
  readonly actors: vtkActor[];
  readonly origin: Vec3;

  private readonly polyData = vtkPolyData.newInstance();
  private readonly mapper = vtkMapper.newInstance({ scalarVisibility: false });
  private readonly actor = vtkActor.newInstance();
  private lines: Line2[] = [];
  private target: DrapeTarget | null = null;
  private style: LineStyle;

  constructor(id: string, origin: Vec3, style: LineStyle) {
    this.id = id;
    this.origin = origin;
    this.style = { ...style };
    this.mapper.setInputData(this.polyData);
    // Pulls the lines toward the camera in depth-buffer units, which do not grow with z scale.
    this.mapper.setResolveCoincidentTopology(Resolve.PolygonOffset);
    this.mapper.setRelativeCoincidentTopologyLineOffsetParameters(0, -4);
    // Not picked: picks go through to the surfaces and points.
    this.actor.setPickable(false);
    this.actor.setMapper(this.mapper);
    this.actor.setPosition(...origin);
    this.actor.getProperty().setLighting(false);
    this.actor.setVisibility(false);
    this.actors = [this.actor];
    this.setStyle(this.style);
  }

  getStyle(): LineStyle {
    return { ...this.style };
  }

  setStyle(style: Partial<LineStyle>): void {
    this.style = { ...this.style, ...style };
    const property = this.actor.getProperty();
    property.setColor(...hexToRgb(this.style.color));
    property.setLineWidth(this.style.width);
  }

  get hasLines(): boolean {
    return this.lines.length > 0;
  }

  /** Points in the draped lines: 0 until there are lines and a target. */
  get pointCount(): number {
    return this.polyData.getPoints().getNumberOfPoints();
  }

  setLines(lines: Line2[]): void {
    this.lines = lines;
    this.rebuild();
  }

  setDrapeTarget(target: DrapeTarget | null): void {
    if (target === this.target) return;
    this.target = target;
    this.rebuild();
  }

  setVisible(visible: boolean): void {
    this.actor.setVisibility(visible);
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

  private rebuild(): void {
    const { points, lines } =
      this.target && this.lines.length > 0
        ? drapeLines(this.lines, this.target.grid, { origin: this.origin, maxSegment: this.target.maxSegment })
        : { points: new Float32Array(), lines: new Uint32Array() };
    this.polyData.getPoints().setData(points, 3);
    this.polyData.getLines().setData(lines);
    this.polyData.modified();
  }
}
