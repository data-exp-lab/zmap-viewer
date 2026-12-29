import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper';
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray';
import { ColorMode, ScalarMode } from '@kitware/vtk.js/Rendering/Core/Mapper/Constants';
import { Resolve } from '@kitware/vtk.js/Rendering/Core/Mapper/CoincidentTopologyHelper';
import type { Vec3 } from '@data-exp-lab/core';
import { scaleBarGeometry, type ScaleBarSpec } from '../scaleBar.ts';

const SHADES: readonly Vec3[] = [
  [30, 30, 30],
  [240, 240, 240],
];
/** Drawn wider behind the stripes, so both shades stand out on a light or a dark background. */
const EDGE_COLOR: Vec3 = [0.5, 0.5, 0.5];
const WIDTH = 5;

/** The scale bar of {@link scaleBarGeometry}: striped lines over a grey edge, unlit and not pickable. */
export class ScaleBarLayer {
  readonly actors: vtkActor[];

  private readonly data = vtkPolyData.newInstance();
  private readonly edgeMapper = vtkMapper.newInstance({ scalarVisibility: false });
  private readonly stripeMapper = vtkMapper.newInstance();
  private readonly edge = vtkActor.newInstance();
  private readonly stripes = vtkActor.newInstance();
  private origin: Vec3 = [0, 0, 0];
  private zScale = 1;
  private spec: ScaleBarSpec | null = null;
  private shown = false;

  constructor() {
    this.edgeMapper.setInputData(this.data);
    this.stripeMapper.setInputData(this.data);
    this.stripeMapper.setResolveCoincidentTopology(Resolve.PolygonOffset);
    this.stripeMapper.setRelativeCoincidentTopologyLineOffsetParameters(0, -6);
    this.stripeMapper.setColorMode(ColorMode.DIRECT_SCALARS);
    this.stripeMapper.setScalarMode(ScalarMode.USE_CELL_FIELD_DATA);
    this.stripeMapper.setColorByArrayName('shade');
    this.edge.setMapper(this.edgeMapper);
    this.stripes.setMapper(this.stripeMapper);
    this.edge.getProperty().setColor(...EDGE_COLOR);
    this.edge.getProperty().setLineWidth(WIDTH + 2);
    this.stripes.getProperty().setLineWidth(WIDTH);
    this.actors = [this.edge, this.stripes];
    for (const a of this.actors) {
      a.setPickable(false);
      a.getProperty().setLighting(false);
      a.setVisibility(false);
    }
  }

  /** Draws the bar as `spec` says; null hides it. */
  setSpec(spec: ScaleBarSpec | null): void {
    this.spec = spec;
    if (spec) {
      const g = scaleBarGeometry(spec);
      this.origin = g.origin;
      this.data.getPoints().setData(g.points, 3);
      this.data.getLines().setData(g.lines);
      const rgb = new Uint8Array(g.shades.length * 3);
      g.shades.forEach((s, k) => rgb.set(SHADES[s], 3 * k));
      this.data.getCellData().setScalars(vtkDataArray.newInstance({ name: 'shade', values: rgb, numberOfComponents: 3 }));
      this.data.modified();
      this.place();
    }
    this.applyVisibility();
  }

  setVisible(visible: boolean): void {
    this.shown = visible;
    this.applyVisibility();
  }

  setZScale(scale: number): void {
    this.zScale = scale;
    this.place();
  }

  get visible(): boolean {
    return this.edge.getVisibility();
  }

  get current(): ScaleBarSpec | null {
    return this.spec;
  }

  dispose(): void {
    for (const o of [this.edge, this.stripes, this.edgeMapper, this.stripeMapper, this.data]) o.delete();
  }

  private place(): void {
    const [ox, oy, oz] = this.origin;
    for (const a of this.actors) {
      a.setScale(1, 1, this.zScale);
      a.setPosition(ox, oy, oz * this.zScale);
    }
  }

  private applyVisibility(): void {
    for (const a of this.actors) a.setVisibility(this.shown && this.spec !== null);
  }
}
