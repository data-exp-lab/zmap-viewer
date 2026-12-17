import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper';
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData';
import { Resolve } from '@kitware/vtk.js/Rendering/Core/Mapper/CoincidentTopologyHelper';
import { DEFAULT_LINES } from '../model/document';
import { drapeLines, type DrapeTarget, type Line2 } from './boundaries/drape';
import { hexToRgb, type SceneLayer, type Vec3 } from './layers';

export type BoundaryKind = 'state' | 'county';

export interface LineStyle {
  /** `#rrggbb` */
  color: string;
  /** Pixels. */
  width: number;
}

export const DEFAULT_LINE_STYLES: Readonly<Record<BoundaryKind, Readonly<LineStyle>>> = {
  state: { color: DEFAULT_LINES.state.color, width: DEFAULT_LINES.state.width },
  county: { color: DEFAULT_LINES.county.color, width: DEFAULT_LINES.county.width },
};

const KINDS: BoundaryKind[] = ['state', 'county'];

interface KindParts {
  polyData: vtkPolyData;
  mapper: vtkMapper;
  actor: vtkActor;
  lines: Line2[];
  visible: boolean;
  style: LineStyle;
}

/** State and county lines draped on one surface. Input lines are in scene x/y. */
export class BoundaryLayer implements SceneLayer {
  readonly id = 'boundaries';
  readonly label = 'Boundaries';
  readonly actors: vtkActor[];
  readonly origin: Vec3;
  /** Where the lines came from, once set. */
  attribution = '';

  private readonly parts: Record<BoundaryKind, KindParts>;
  private target: DrapeTarget | null = null;
  private visible = true;

  constructor(origin: Vec3 = [0, 0, 0]) {
    this.origin = origin;
    const make = (kind: BoundaryKind): KindParts => {
      const polyData = vtkPolyData.newInstance();
      const mapper = vtkMapper.newInstance({ scalarVisibility: false });
      mapper.setInputData(polyData);
      // Pulls the lines toward the camera in depth-buffer units, which do not grow with z scale.
      mapper.setResolveCoincidentTopology(Resolve.PolygonOffset);
      mapper.setRelativeCoincidentTopologyLineOffsetParameters(0, -4);
      const actor = vtkActor.newInstance();
      // Not data: picks go through it.
      actor.setPickable(false);
      actor.setMapper(mapper);
      actor.setPosition(...origin);
      actor.getProperty().setLighting(false);
      actor.setVisibility(false);
      return { polyData, mapper, actor, lines: [], visible: false, style: { ...DEFAULT_LINE_STYLES[kind] } };
    };
    this.parts = { state: make('state'), county: make('county') };
    this.actors = KINDS.map((k) => this.parts[k].actor);
    for (const kind of KINDS) this.setStyle(kind, this.parts[kind].style);
  }

  getStyle(kind: BoundaryKind): LineStyle {
    return { ...this.parts[kind].style };
  }

  setStyle(kind: BoundaryKind, style: Partial<LineStyle>): void {
    const part = this.parts[kind];
    part.style = { ...part.style, ...style };
    const property = part.actor.getProperty();
    property.setColor(...hexToRgb(part.style.color));
    property.setLineWidth(part.style.width);
  }

  get drapeTarget(): DrapeTarget | null {
    return this.target;
  }

  get hasLines(): boolean {
    return KINDS.some((k) => this.parts[k].lines.length > 0);
  }

  isKindVisible(kind: BoundaryKind): boolean {
    return this.parts[kind].visible;
  }

  setLines(kind: BoundaryKind, lines: Line2[]): void {
    this.parts[kind].lines = lines;
    this.rebuild(kind);
  }

  setDrapeTarget(target: DrapeTarget | null): void {
    this.target = target;
    for (const kind of KINDS) this.rebuild(kind);
  }

  setKindVisible(kind: BoundaryKind, visible: boolean): void {
    this.parts[kind].visible = visible;
    this.updateVisibility();
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.updateVisibility();
  }

  setOpacity(opacity: number): void {
    for (const kind of KINDS) this.parts[kind].actor.getProperty().setOpacity(opacity);
  }

  setZScale(scale: number): void {
    const [ox, oy, oz] = this.origin;
    for (const kind of KINDS) {
      const { actor } = this.parts[kind];
      actor.setScale(1, 1, scale);
      actor.setPosition(ox, oy, oz * scale);
    }
  }

  setElevationColoring(): void {}

  dispose(): void {
    for (const kind of KINDS) {
      const { actor, mapper, polyData } = this.parts[kind];
      actor.delete();
      mapper.delete();
      polyData.delete();
    }
  }

  private updateVisibility(): void {
    for (const kind of KINDS) this.parts[kind].actor.setVisibility(this.visible && this.parts[kind].visible);
  }

  private rebuild(kind: BoundaryKind): void {
    const part = this.parts[kind];
    const { points, lines } =
      this.target && part.lines.length > 0
        ? drapeLines(part.lines, this.target.grid, { origin: this.origin, maxSegment: this.target.maxSegment })
        : { points: new Float32Array(), lines: new Uint32Array() };
    part.polyData.getPoints().setData(points, 3);
    part.polyData.getLines().setData(lines);
    part.polyData.modified();
  }
}
