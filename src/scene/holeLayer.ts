import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper';
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray';
import vtkLookupTable from '@kitware/vtk.js/Common/Core/LookupTable';
import { ColorMode, ScalarMode } from '@kitware/vtk.js/Rendering/Core/Mapper/Constants';
import { Resolve } from '@kitware/vtk.js/Rendering/Core/Mapper/CoincidentTopologyHelper';
import type { HoleValues } from '@data-exp-lab/formats';
import type { ColormapName } from '../model/colormaps';
import { MISSING_COLOR } from '../model/categories';
import { applyImageLut, buildImageLut } from './colorMap';
import { hexToRgb, type Vec3 } from './layers';

/** What a hole shows: one property's values, colored by a colormap or by category. */
export type HoleColoring =
  | { kind: 'none' }
  | { kind: 'number'; values: HoleValues; samples: boolean; colormap: ColormapName; range: [number, number] }
  | { kind: 'category'; values: HoleValues; colors: ReadonlyMap<string, string> };

/** Geometry of one hole's values, in feet below the collar: segments as point pairs, with what colors them. */
export interface HoleGeometry {
  /** Depths of the points, two per segment for intervals, one per sample for samples. */
  depths: Float64Array;
  /** Line cells: for intervals, one per interval; for samples, one polyline. */
  cells: Uint32Array;
  /** Per point (samples) or per cell (intervals), when colored by number. */
  scalars?: Float32Array;
  /** Per cell, RGB, when colored by category. */
  rgb?: Uint8Array;
  perPoint: boolean;
}

/** The geometry for a coloring; exported for tests. */
export function holeGeometry(coloring: HoleColoring): HoleGeometry | null {
  if (coloring.kind === 'none') return null;
  const { from, to } = coloring.values;
  const n = from.length;
  if (n === 0) return null;
  if (coloring.kind === 'number' && coloring.samples) {
    if (n < 2) return null;
    const cells = new Uint32Array(n + 1);
    cells[0] = n;
    for (let k = 0; k < n; k++) cells[k + 1] = k;
    return { depths: Float64Array.from(from), cells, scalars: Float32Array.from(coloring.values.numbers!), perPoint: true };
  }
  const depths = new Float64Array(2 * n);
  const cells = new Uint32Array(3 * n);
  for (let k = 0; k < n; k++) {
    depths[2 * k] = from[k];
    depths[2 * k + 1] = to[k];
    cells.set([2, 2 * k, 2 * k + 1], 3 * k);
  }
  if (coloring.kind === 'number') return { depths, cells, scalars: Float32Array.from(coloring.values.numbers!), perPoint: false };
  const rgb = new Uint8Array(3 * n);
  const missing = hexToRgb(MISSING_COLOR);
  coloring.values.categories!.forEach((c, k) => {
    const color = coloring.colors.get(c);
    const [r, g, b] = color ? hexToRgb(color) : missing;
    rgb.set([Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)], 3 * k);
  });
  return { depths, cells, rgb, perPoint: false };
}

const STEM_COLOR: Vec3 = [0.55, 0.55, 0.55];
const SELECTED_COLOR: Vec3 = [1, 1, 1];

/**
 * One vertical drilled hole: a thin stem from the collar to its total depth, and the shown
 * property drawn over it. Scene x/y of the collar; elevations in feet (`collar` minus depth).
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
  private xy: [number, number];
  private collar = 0;
  private depth: number;
  private coloring: HoleColoring = { kind: 'none' };
  private width = 4;
  private selected = false;

  constructor(id: string, origin: Vec3, xy: [number, number], depth: number) {
    this.id = id;
    this.origin = origin;
    this.xy = xy;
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

  /** Collar and bottom in scene coordinates, elevations in feet (before vertical exaggeration). */
  get ends(): [Vec3, Vec3] {
    const [x, y] = this.xy;
    return [
      [x, y, this.collar],
      [x, y, this.collar - this.depth],
    ];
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
    const x = this.xy[0] - ox;
    const y = this.xy[1] - oy;
    const top = this.collar - oz;
    this.stem.getPoints().setData(Float32Array.of(x, y, top, x, y, top - this.depth), 3);
    this.stem.getLines().setData(Uint32Array.of(2, 0, 1));
    this.stem.modified();

    const g = holeGeometry(this.coloring);
    const points = new Float32Array(3 * (g?.depths.length ?? 0));
    g?.depths.forEach((d, k) => points.set([x, y, top - d], 3 * k));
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
