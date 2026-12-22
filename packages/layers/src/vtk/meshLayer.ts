import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper';
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray';
import type { vtkColorTransferFunction } from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import { ColorMode, ScalarMode } from '@kitware/vtk.js/Rendering/Core/Mapper/Constants';
import { MISSING_COLOR } from '../categories.ts';
import { hexToRgb } from '../color.ts';
import { DEFAULT_COLORMAP } from '../colormaps.ts';
import { featureColor, meshBounds, meshTriangle, orientTriangles, triangleCount, unionBounds, vertexNormals, type MeshColoring, type MeshFeature } from '../meshes.ts';
import { applyColormap, applyElevationRange, buildElevationLut } from './colorMap.ts';
import type { Bounds, SceneLayer, Vec3 } from './surface.ts';

/** The color of the highlighted feature. */
export const HIGHLIGHT_COLOR = '#ffd400';

export interface MeshLayerOptions {
  /** Called when features add or take out actors, so that whoever holds the renderer can follow. */
  onActorsChanged?: (added: vtkActor[], removed: vtkActor[]) => void;
}

interface Part {
  feature: MeshFeature;
  actor: vtkActor;
  mapper: vtkMapper;
  polyData: vtkPolyData;
  /** Scene coordinates, unscaled. */
  bounds: Bounds;
  /** Absolute elevation of each vertex, made when first colored by elevation. */
  elevations: Float32Array | null;
}

/**
 * Triangle meshes, one actor per feature: surfaces cut by faults, closed bodies, steep faults.
 * Each actor sits at its mesh's origin so that large coordinates stay float32-precise. Both
 * sides are lit alike: the triangles are given one winding across each connected piece and
 * normals that follow it, whatever winding the file had.
 */
export class MeshLayer implements SceneLayer {
  readonly id: string;
  readonly label: string;
  /** The colormap of elevation and numeric coloring, for legends. */
  readonly lut: vtkColorTransferFunction;

  /** The part drawn of each feature, by row. */
  private readonly parts = new Map<number, Part>();
  /** The layer's own parts of the features drawn in more detail, kept to go back to. */
  private readonly own = new Map<number, Part>();
  private keeps: ((row: number) => boolean) | null = null;
  private highlighted: number | null = null;
  private readonly onActorsChanged: MeshLayerOptions['onActorsChanged'];
  private coloring: MeshColoring = { kind: 'color', color: '#b8a98c' };
  private visible = true;
  private opacity = 1;
  private zScale = 1;

  constructor(id: string, label: string, options: MeshLayerOptions = {}) {
    this.id = id;
    this.label = label;
    this.onActorsChanged = options.onActorsChanged;
    this.lut = buildElevationLut(0, 1, DEFAULT_COLORMAP);
  }

  get actors(): vtkActor[] {
    return [...this.parts.values()].map((p) => p.actor);
  }

  /** Table rows of the features drawn, in the order they were added. */
  get rows(): number[] {
    return [...this.parts.keys()];
  }

  get triangles(): number {
    let n = 0;
    for (const p of this.parts.values()) n += triangleCount(p.feature.mesh);
    return n;
  }

  /** How many features the filter leaves shown. */
  get shownCount(): number {
    let n = 0;
    for (const row of this.parts.keys()) if (this.isShown(row)) n++;
    return n;
  }

  /** Whether the filter shows the feature at this row (whether or not the layer is visible). */
  isShown(row: number): boolean {
    return this.keeps?.(row) ?? true;
  }

  /** Bounds of every feature in scene coordinates, elevations in feet before vertical exaggeration. */
  get dataBounds(): Bounds {
    return unionBounds([...this.parts].map(([row, p]) => (this.own.get(row) ?? p).bounds));
  }

  /** Smallest and largest elevation drawn, feet; null while there is nothing. */
  get zRange(): [number, number] | null {
    const b = this.dataBounds;
    return b[4] <= b[5] ? [b[4], b[5]] : null;
  }

  /** The range the colormap spans now; null when each feature has one color. */
  get colorRange(): [number, number] | null {
    return this.coloring.kind === 'elevation' || this.coloring.kind === 'number' ? this.coloring.range : null;
  }

  /** Adds the feature, or replaces the one with its row. */
  setFeature(feature: MeshFeature): void {
    if ((this.own.get(feature.row) ?? this.parts.get(feature.row))?.feature === feature) return;
    this.setDetail(feature.row, null);
    const old = this.parts.get(feature.row);
    if (old) this.parts.delete(feature.row);
    const part = this.makePart(feature);
    this.parts.set(feature.row, part);
    this.onActorsChanged?.([part.actor], old ? [old.actor] : []);
    if (old) MeshLayer.release(old);
  }

  removeFeature(row: number): void {
    this.setDetail(row, null);
    const part = this.parts.get(row);
    if (!part) return;
    this.parts.delete(row);
    this.onActorsChanged?.([], [part.actor]);
    MeshLayer.release(part);
  }

  /**
   * Draws `mesh` in place of the feature's own, or its own again with null. Its own is kept, and
   * still gives the layer's bounds.
   */
  setDetail(row: number, mesh: MeshFeature['mesh'] | null): void {
    const drawn = this.parts.get(row);
    const kept = this.own.get(row);
    if (!drawn || (!mesh && !kept)) return;
    const next = mesh ? this.makePart({ row, mesh }) : kept!;
    if (mesh) this.own.set(row, kept ?? drawn);
    else this.own.delete(row);
    this.parts.set(row, next);
    this.onActorsChanged?.([next.actor], [drawn.actor]);
    // What was drawn is released unless it is the feature's own, which is kept or drawn again.
    if (kept && drawn !== kept) MeshLayer.release(drawn);
  }

  /** Hides the features `keeps` rejects, now and as they are added; null shows all. */
  setFilter(keeps: ((row: number) => boolean) | null): void {
    this.keeps = keeps;
    for (const p of this.allParts()) this.applyVisibility(p);
  }

  /** Marks the feature at `row` in {@link HIGHLIGHT_COLOR}; null marks none. */
  setHighlight(row: number | null): void {
    if (row === this.highlighted) return;
    this.highlighted = row;
    for (const p of this.allParts()) this.applyColoring(p);
  }

  /** Draws exactly `features`: those already drawn stay as they are, others are added or taken out. */
  setFeatures(features: readonly MeshFeature[]): void {
    const rows = new Set(features.map((f) => f.row));
    for (const row of [...this.parts.keys()]) if (!rows.has(row)) this.removeFeature(row);
    for (const f of features) this.setFeature(f);
  }

  setColoring(coloring: MeshColoring): void {
    this.coloring = coloring;
    if (coloring.kind === 'elevation' || coloring.kind === 'number') {
      applyColormap(this.lut, coloring.colormap);
      const [lo, hi] = coloring.range;
      applyElevationRange(this.lut, lo, hi > lo ? hi : lo + 1);
    }
    for (const part of this.allParts()) this.applyColoring(part);
  }

  /** The color feature `row` is drawn in, 0–1, or null where its vertices are colored by elevation or it is not drawn. */
  featureRgb(row: number): Vec3 | null {
    const part = this.parts.get(row);
    if (!part || part.mapper.getScalarVisibility()) return null;
    return part.actor.getProperty().getColor() as Vec3;
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    for (const p of this.allParts()) this.applyVisibility(p);
  }

  setOpacity(opacity: number): void {
    this.opacity = opacity;
    for (const p of this.allParts()) p.actor.getProperty().setOpacity(opacity);
  }

  setZScale(scale: number): void {
    this.zScale = scale;
    for (const p of this.allParts()) MeshLayer.place(p, scale);
  }

  /** No-op: meshes keep their own color scales. */
  setElevationColoring(): void {}

  /** The table row of the feature `actor` draws, or null if it is not this layer's. */
  rowOf(actor: unknown): number | null {
    for (const [row, p] of this.parts) if (p.actor === actor) return row;
    return null;
  }

  /** The corners of triangle `cell` (a cell id, as vtk.js's selector reports it) of the feature `actor` draws, in scene coordinates. */
  cellTriangle(actor: unknown, cell: number): [Vec3, Vec3, Vec3] | null {
    const row = this.rowOf(actor);
    return row === null ? null : meshTriangle(this.parts.get(row)!.feature.mesh, cell);
  }

  dispose(): void {
    const actors = this.actors;
    for (const p of this.allParts()) MeshLayer.release(p);
    this.parts.clear();
    this.own.clear();
    if (actors.length) this.onActorsChanged?.([], actors);
    this.lut.delete();
  }

  private allParts(): Part[] {
    return [...this.parts.values(), ...this.own.values()];
  }

  private applyVisibility(part: Part): void {
    part.actor.setVisibility(this.visible && this.isShown(part.feature.row));
  }

  private makePart(feature: MeshFeature): Part {
    const { positions, indices } = feature.mesh;
    const oriented = orientTriangles(indices);
    const n = triangleCount(feature.mesh);
    const cells = new Uint32Array(4 * n);
    for (let t = 0; t < n; t++) cells.set([3, oriented[3 * t], oriented[3 * t + 1], oriented[3 * t + 2]], 4 * t);
    const polyData = vtkPolyData.newInstance();
    polyData.getPoints().setData(positions, 3);
    polyData.getPolys().setData(cells);
    polyData.getPointData().setNormals(vtkDataArray.newInstance({ name: 'normals', numberOfComponents: 3, values: vertexNormals(positions, oriented) }));
    const mapper = vtkMapper.newInstance({ scalarVisibility: false });
    mapper.setInputData(polyData);
    const actor = vtkActor.newInstance();
    actor.setMapper(mapper);
    const property = actor.getProperty();
    property.setOpacity(this.opacity);
    property.setAmbient(0.15);
    property.setDiffuse(0.85);
    const part: Part = { feature, actor, mapper, polyData, bounds: meshBounds(feature.mesh), elevations: null };
    MeshLayer.place(part, this.zScale);
    this.applyVisibility(part);
    this.applyColoring(part);
    return part;
  }

  private applyColoring(part: Part): void {
    const { mapper, polyData, actor } = part;
    const c = this.coloring;
    if (part.feature.row === this.highlighted) {
      mapper.setScalarVisibility(false);
      actor.getProperty().setColor(...hexToRgb(HIGHLIGHT_COLOR));
      return;
    }
    if (c.kind === 'elevation') {
      if (!part.elevations) {
        const { positions, origin } = part.feature.mesh;
        part.elevations = new Float32Array(positions.length / 3);
        for (let k = 0; k < part.elevations.length; k++) part.elevations[k] = positions[3 * k + 2] + origin[2];
        polyData.getPointData().setScalars(vtkDataArray.newInstance({ name: 'elevation', numberOfComponents: 1, values: part.elevations }));
      }
      actor.getProperty().setColor(1, 1, 1);
      mapper.setLookupTable(this.lut);
      mapper.setUseLookupTableScalarRange(true);
      mapper.setColorMode(ColorMode.MAP_SCALARS);
      mapper.setScalarMode(ScalarMode.USE_POINT_DATA);
      mapper.setInterpolateScalarsBeforeMapping(true);
      mapper.setScalarVisibility(true);
      return;
    }
    mapper.setScalarVisibility(false);
    const hex = featureColor(c, part.feature.row);
    if (hex !== null) {
      actor.getProperty().setColor(...hexToRgb(hex));
      return;
    }
    const value = c.kind === 'number' ? c.values[part.feature.row] : NaN;
    if (!Number.isFinite(value)) {
      actor.getProperty().setColor(...hexToRgb(MISSING_COLOR));
      return;
    }
    const rgb = [0, 0, 0];
    this.lut.getColor(value, rgb);
    actor.getProperty().setColor(rgb[0], rgb[1], rgb[2]);
  }

  private static place(part: Part, scale: number): void {
    const [ox, oy, oz] = part.feature.mesh.origin;
    part.actor.setScale(1, 1, scale);
    part.actor.setPosition(ox, oy, oz * scale);
  }

  private static release(part: Part): void {
    part.actor.delete();
    part.mapper.delete();
    part.polyData.delete();
  }
}
