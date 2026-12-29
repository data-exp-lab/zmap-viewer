/**
 * The minimap's geometry: layer footprints and the view seen from straight above, fitted into a
 * small canvas. Scene x/y are east and north; canvas y runs down. Nothing here touches the DOM.
 */
import { formatDistance, type HorizontalUnit, type LayerKind } from '@data-exp-lab/layers';
import type { RegularGrid } from '@data-exp-lab/formats';
import type { Box, Point2 } from '@data-exp-lab/core';

/** Where a layer lies on the ground, in scene x/y. */
export interface LayerExtent {
  id: string;
  label: string;
  kind: LayerKind;
  visible: boolean;
  /** Bundled reference lines span far more than the data; the map is not fitted to them. */
  reference: boolean;
  /** [xmin, xmax, ymin, ymax], or a point for a layer that is one (a vertical hole). */
  box: Box;
  /** An angled hole seen from above, from its collar. */
  line?: Point2[];
  /** Where a surface has data, on a coarse grid over `box`. */
  coverage?: Coverage;
}

/** Cells over a box, row-major from the bottom-left (south-west); 1 where there is data. */
export interface Coverage {
  nx: number;
  ny: number;
  cells: Uint8Array;
}

/**
 * Where `grid` has values, on at most `maxCells` cells along its longer side: a cell is covered when
 * any node in it has a value.
 */
export function gridCoverage(grid: RegularGrid, maxCells = 64): Coverage {
  const step = Math.max(1, Math.ceil(Math.max(grid.nx, grid.ny) / maxCells));
  const nx = Math.ceil(grid.nx / step);
  const ny = Math.ceil(grid.ny / step);
  const cells = new Uint8Array(nx * ny);
  for (let j = 0; j < grid.ny; j++) {
    const row = Math.floor(j / step) * nx;
    for (let i = 0; i < grid.nx; i++) {
      if (!Number.isNaN(grid.values[j * grid.nx + i])) cells[row + Math.floor(i / step)] = 1;
    }
  }
  return { nx, ny, cells };
}

/** What the camera sees, from above. */
export interface ViewOutline {
  /** The camera's ground position. */
  eye: Point2;
  /** Degrees clockwise from north. */
  heading: number;
  /** The ground in view; empty when the view misses the ground. */
  polygon: Point2[];
}

export interface MapFrame {
  /** Scene units per canvas pixel. */
  scale: number;
  toCanvas(p: Point2): Point2;
  toScene(p: Point2): Point2;
}

export function unionBox(boxes: readonly Box[]): Box | null {
  if (boxes.length === 0) return null;
  const u: Box = [Infinity, -Infinity, Infinity, -Infinity];
  for (const b of boxes) {
    u[0] = Math.min(u[0], b[0]);
    u[1] = Math.max(u[1], b[1]);
    u[2] = Math.min(u[2], b[2]);
    u[3] = Math.max(u[3], b[3]);
  }
  return u;
}

/**
 * The area the map shows: every layer's extent (reference lines only when nothing else has one),
 * padded so a point layer is not a dot on the edge. The camera is not in it: from far away, it
 * would shrink the data to a speck; the map shows it at the edge instead ({@link clampToCanvas}).
 */
export function mapArea(layers: readonly LayerExtent[]): Box | null {
  const own = layers.filter((l) => !l.reference).map((l) => l.box);
  const u = unionBox(own.length > 0 ? own : layers.map((l) => l.box));
  if (!u || !u.every(Number.isFinite)) return null;
  const span = Math.max(u[1] - u[0], u[3] - u[2]) || 1;
  const pad = span * 0.06;
  return [u[0] - pad, u[1] + pad, u[2] - pad, u[3] + pad];
}

/** Fits `area` into a `width` × `height` canvas, centred, keeping its aspect; north is up. */
export function fitFrame(area: Box, width: number, height: number): MapFrame {
  const w = Math.max(area[1] - area[0], 1e-9);
  const h = Math.max(area[3] - area[2], 1e-9);
  const scale = Math.max(w / width, h / height);
  const cx = (area[0] + area[1]) / 2;
  const cy = (area[2] + area[3]) / 2;
  return {
    scale,
    toCanvas: ([x, y]) => [width / 2 + (x - cx) / scale, height / 2 - (y - cy) / scale],
    toScene: ([px, py]) => [cx + (px - width / 2) * scale, cy - (py - height / 2) * scale],
  };
}

/** Layers under a scene point, topmost (last drawn) first; a point layer counts within `tolerance` scene units. */
export function layersAt(layers: readonly LayerExtent[], [x, y]: Point2, tolerance: number): LayerExtent[] {
  return layers
    .filter(({ box: b }) => x >= b[0] - tolerance && x <= b[1] + tolerance && y >= b[2] - tolerance && y <= b[3] + tolerance)
    .reverse();
}

/** A "nice" length for a scale bar no longer than `maxUnits`: 1, 2 or 5 times a power of ten. */
export function scaleBarLength(maxUnits: number): number {
  if (!(maxUnits > 0)) return 0;
  const power = 10 ** Math.floor(Math.log10(maxUnits));
  for (const step of [5, 2, 1]) if (step * power <= maxUnits) return step * power;
  return power;
}

const FOOT = 0.3048;
const MILE = 5280;

/**
 * The minimap's scale bar for at most `maxScene` scene units: a round length in metres (or km), in
 * feet (or whole miles past a mile) for a scene in feet, else in scene units; its length in scene
 * units and its label.
 */
export function mapScaleBar(maxScene: number, unit: HorizontalUnit): { length: number; label: string } {
  const perUnit = unit.name === 'm' ? unit.metres : unit.name === 'ft' ? unit.metres / FOOT : 1;
  const max = maxScene * perUnit;
  const inUnit = unit.name === 'ft' && max >= MILE ? scaleBarLength(max / MILE) * MILE : scaleBarLength(max);
  const length = inUnit / perUnit;
  return { length, label: length > 0 ? formatDistance(length, unit) : '' };
}

/** `p` moved toward the canvas centre until it is `margin` pixels inside; `inside` says whether it already was. */
export function clampToCanvas([x, y]: Point2, width: number, height: number, margin: number): { point: Point2; inside: boolean } {
  const cx = width / 2;
  const cy = height / 2;
  const dx = x - cx;
  const dy = y - cy;
  const t = Math.min(1, (cx - margin) / Math.abs(dx || 1e-12), (cy - margin) / Math.abs(dy || 1e-12));
  return { point: [cx + dx * t, cy + dy * t], inside: t >= 1 };
}
