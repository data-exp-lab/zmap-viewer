import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper';
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray';
import vtkLookupTable from '@kitware/vtk.js/Common/Core/LookupTable';
import { ColorMode, ScalarMode } from '@kitware/vtk.js/Rendering/Core/Mapper/Constants';
import { Resolve } from '@kitware/vtk.js/Rendering/Core/Mapper/CoincidentTopologyHelper';
import type { Vec3 } from '@data-exp-lab/core';
import { holeOffsetAt, holePolyline, type HoleStation } from '@data-exp-lab/formats';
import { MISSING_COLOR } from '../categories.ts';
import { hexToRgb } from '../color.ts';
import { holeGeometry, type HoleColoring } from '../holes.ts';
import { applyImageLut, buildImageLut } from './colorMap.ts';

const STEM_COLOR: Vec3 = [0.55, 0.55, 0.55];
const SELECTED_COLOR: Vec3 = [1, 1, 1];

/**
 * One drilled hole: a thin stem along it from the collar to its total depth, and the shown
 * property drawn over it. Its path is in stations whose `east` and `north` are scene x and y, the
 * first at the collar; elevations are in feet (`collar` minus `down`).
 */
export class HoleLayer {
  readonly id: string;
  readonly actors: vtkActor[];
  readonly origin: Vec3;

  private readonly stem = vtkPolyData.newInstance();
  private readonly stemMapper = vtkMapper.newInstance({ scalarVisibility: false });
  private readonly stemActor = vtkActor.newInstance();
  private readonly data = vtkPolyData.newInstance();
  private readonly dataMapper = vtkMapper.newInstance();
  private readonly dataActor = vtkActor.newInstance();
  private lut: vtkLookupTable | null = null;
  private path: readonly HoleStation[];
  private collar = 0;
  private depth: number;
  private coloring: HoleColoring = { kind: 'none' };
  private width = 4;
  private selected = false;

  constructor(id: string, origin: Vec3, path: readonly HoleStation[], depth: number) {
    this.id = id;
    this.origin = origin;
    this.path = path;
    this.depth = depth;
    this.stemMapper.setInputData(this.stem);
    this.dataMapper.setInputData(this.data);
    // The values are drawn over the stem, which they share a line with.
    this.dataMapper.setResolveCoincidentTopology(Resolve.PolygonOffset);
    this.dataMapper.setRelativeCoincidentTopologyLineOffsetParameters(0, -6);
    for (const actor of [this.stemActor, this.dataActor]) {
      actor.setPickable(false);
      actor.getProperty().setLighting(false);
      actor.setVisibility(false);
    }
    this.stemActor.setMapper(this.stemMapper);
    this.dataActor.setMapper(this.dataMapper);
    this.actors = [this.stemActor, this.dataActor];
    this.applyStyle();
    this.rebuild();
  }

  /** Places the hole again, scene coordinates. */
  setPath(path: readonly HoleStation[]): void {
    const same = path.length === this.path.length && path.every((s, k) => s.east === this.path[k].east && s.north === this.path[k].north);
    if (same) return;
    this.path = path;
    this.rebuild();
  }

  setCollar(elevation: number): void {
    if (elevation === this.collar) return;
    this.collar = elevation;
    this.rebuild();
  }

  setColoring(coloring: HoleColoring): void {
    const geometryChanged =
      coloring.kind !== this.coloring.kind ||
      (coloring.kind !== 'none' && this.coloring.kind !== 'none' && coloring.values !== this.coloring.values) ||
      (coloring.kind === 'category' && this.coloring.kind === 'category' && coloring.colors !== this.coloring.colors);
    const prev = this.coloring;
    this.coloring = coloring;
    if (geometryChanged || (coloring.kind === 'number' && prev.kind === 'number' && coloring.samples !== prev.samples)) {
      this.rebuild();
    } else if (coloring.kind === 'number' && this.lut) {
      applyImageLut(this.lut, coloring.colormap, coloring.range);
      this.dataMapper.modified();
    }
  }

  setWidth(width: number): void {
    this.width = width;
    this.applyStyle();
  }

  setSelected(selected: boolean): void {
    if (selected === this.selected) return;
    this.selected = selected;
    this.applyStyle();
  }

  setVisible(visible: boolean): void {
    this.stemActor.setVisibility(visible);
    this.dataActor.setVisibility(visible && this.coloring.kind !== 'none');
  }

  setZScale(scale: number): void {
    const [ox, oy, oz] = this.origin;
    for (const actor of this.actors) {
      actor.setScale(1, 1, scale);
      actor.setPosition(ox, oy, oz * scale);
    }
  }

  /**
   * The collar, any bends and the bottom, in scene coordinates, elevations in feet (before vertical
   * exaggeration): the hole is straight between them.
   */
  get ends(): Vec3[] {
    return holePolyline({ path: [...this.path] }, 0, this.depth).map(([x, y, down]): Vec3 => [x, y, this.collar - down]);
  }

  get visible(): boolean {
    return this.stemActor.getVisibility();
  }

  /** Points in the shown values; for tests and memory checks. */
  get valuePointCount(): number {
    return this.data.getPoints().getNumberOfPoints();
  }

  dispose(): void {
    for (const o of [this.stemActor, this.dataActor, this.stemMapper, this.dataMapper, this.stem, this.data]) o.delete();
    this.lut?.delete();
  }

  private applyStyle(): void {
    const stem = this.stemActor.getProperty();
    // A selected hole gets a thin white outline: its stem, a little wider than its values.
    stem.setColor(...(this.selected ? SELECTED_COLOR : STEM_COLOR));
    stem.setLineWidth(this.selected ? this.width + 2 : 1);
    this.dataActor.getProperty().setLineWidth(this.width);
  }

  private rebuild(): void {
    const [ox, oy, oz] = this.origin;
    const ends = this.ends;
    this.stem.getPoints().setData(Float32Array.from(ends.flatMap(([x, y, z]) => [x - ox, y - oy, z - oz])), 3);
    this.stem.getLines().setData(Uint32Array.of(ends.length, ...ends.keys()));
    this.stem.modified();

    const hole = { path: [...this.path] };
    const bends = this.path.slice(1, -1).map((s) => s.depth);
    const g = holeGeometry(this.coloring, bends);
    const points = new Float32Array(3 * (g?.depths.length ?? 0));
    g?.depths.forEach((d, k) => {
      const [x, y, down] = holeOffsetAt(hole, d);
      points.set([x - ox, y - oy, this.collar - down - oz], 3 * k);
    });
    this.data.getPoints().setData(points, 3);
    this.data.getLines().setData(g?.cells ?? new Uint32Array());
    this.data.getPointData().removeArray('values');
    this.data.getCellData().removeArray('values');
    const mapper = this.dataMapper;
    if (g?.scalars) {
      const array = vtkDataArray.newInstance({ name: 'values', values: g.scalars, numberOfComponents: 1 });
      (g.perPoint ? this.data.getPointData() : this.data.getCellData()).setScalars(array);
      if (!this.lut) {
        this.lut = buildImageLut('Grayscale', [0, 1]);
        this.lut.setNanColor([...hexToRgb(MISSING_COLOR), 1]);
      }
      const c = this.coloring as Extract<HoleColoring, { kind: 'number' }>;
      applyImageLut(this.lut, c.colormap, c.range);
      mapper.setLookupTable(this.lut);
      mapper.setUseLookupTableScalarRange(true);
      mapper.setColorMode(ColorMode.MAP_SCALARS);
      mapper.setInterpolateScalarsBeforeMapping(g.perPoint);
      mapper.setScalarMode(g.perPoint ? ScalarMode.USE_POINT_FIELD_DATA : ScalarMode.USE_CELL_FIELD_DATA);
      mapper.setColorByArrayName('values');
      mapper.setScalarVisibility(true);
    } else if (g?.rgb) {
      this.data.getCellData().setScalars(vtkDataArray.newInstance({ name: 'values', values: g.rgb, numberOfComponents: 3 }));
      mapper.setColorMode(ColorMode.DIRECT_SCALARS);
      mapper.setScalarMode(ScalarMode.USE_CELL_FIELD_DATA);
      mapper.setColorByArrayName('values');
      mapper.setScalarVisibility(true);
    } else {
      mapper.setScalarVisibility(false);
    }
    this.data.modified();
    this.dataActor.setVisibility(this.stemActor.getVisibility() && this.coloring.kind !== 'none');
  }
}
