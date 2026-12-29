import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper';
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData';
import { Resolve } from '@kitware/vtk.js/Rendering/Core/Mapper/CoincidentTopologyHelper';
import type { Vec3 } from '@data-exp-lab/core';

const CORE: Vec3 = [1, 0.82, 0.25];
const EDGE: Vec3 = [0.1, 0.1, 0.1];

/**
 * A measurement: its points as dots and the line between them, a light core over a dark edge so it
 * shows on any surface; drawn over what it lies on, unlit and not pickable. Scene coordinates, feet.
 */
export class MeasureLayer {
  readonly actors: vtkActor[];

  private readonly data = vtkPolyData.newInstance();
  private readonly mappers = [vtkMapper.newInstance({ scalarVisibility: false }), vtkMapper.newInstance({ scalarVisibility: false })];
  private origin: Vec3 = [0, 0, 0];
  private zScale = 1;
  private count = 0;

  constructor() {
    this.actors = this.mappers.map((mapper, k) => {
      mapper.setInputData(this.data);
      // The points lie on surfaces; draw them in front.
      mapper.setResolveCoincidentTopology(Resolve.PolygonOffset);
      mapper.setRelativeCoincidentTopologyLineOffsetParameters(0, k ? -8 : -6);
      mapper.setRelativeCoincidentTopologyPointOffsetParameters(0, k ? -8 : -6);
      const actor = vtkActor.newInstance();
      actor.setMapper(mapper);
      actor.setPickable(false);
      const p = actor.getProperty();
      p.setLighting(false);
      p.setColor(...(k ? CORE : EDGE));
      p.setLineWidth(k ? 2 : 4);
      p.setPointSize(k ? 7 : 11);
      actor.setVisibility(false);
      return actor;
    });
  }

  /** Its points, none to hide it. */
  setPoints(points: readonly Vec3[]): void {
    this.count = points.length;
    if (points.length) {
      this.origin = points[0];
      const [ox, oy, oz] = this.origin;
      this.data.getPoints().setData(Float32Array.from(points.flatMap(([x, y, z]) => [x - ox, y - oy, z - oz])), 3);
      this.data.getVerts().setData(Uint32Array.from(points.flatMap((_, k) => [1, k])));
      this.data.getLines().setData(points.length > 1 ? Uint32Array.of(points.length, ...points.keys()) : new Uint32Array());
      this.data.modified();
      this.place();
    }
    for (const a of this.actors) a.setVisibility(points.length > 0);
  }

  setZScale(scale: number): void {
    this.zScale = scale;
    this.place();
  }

  get pointCount(): number {
    return this.count;
  }

  dispose(): void {
    for (const o of [...this.actors, ...this.mappers, this.data]) o.delete();
  }

  private place(): void {
    const [ox, oy, oz] = this.origin;
    for (const a of this.actors) {
      a.setScale(1, 1, this.zScale);
      a.setPosition(ox, oy, oz * this.zScale);
    }
  }
}
