import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray';
import vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData';
import vtkImageMarchingSquares from '@kitware/vtk.js/Filters/General/ImageMarchingSquares';
import type { RegularGrid } from '@data-exp-lab/formats';

/** Lines of one elevation, in the grid's x/y; open lines end at the grid's edge or at empty nodes, closed ones repeat their first point. */
export interface Contour {
  level: number;
  lines: [number, number][][];
}

/** Multiples of `interval` strictly between `min` and `max`, at most `maxLevels` of them. */
export function contourLevels(min: number, max: number, interval: number, maxLevels = 500): number[] {
  if (!(interval > 0) || !Number.isFinite(min) || !Number.isFinite(max)) return [];
  const first = Math.floor(min / interval) + 1;
  const last = Math.ceil(max / interval) - 1;
  if (last - first + 1 > maxLevels) throw new Error(`contours: ${last - first + 1} levels, more than ${maxLevels}`);
  const levels: number[] = [];
  for (let k = first; k <= last; k++) levels.push(k * interval);
  return levels;
}

/**
 * Contour lines of a grid at each level, by vtk.js's marching squares. Cells with an empty (NaN)
 * corner get none: the filter would otherwise read NaN as below every level and outline the gaps.
 */
export function contourGrid(grid: RegularGrid, levels: readonly number[]): Contour[] {
  const { nx, ny, xmin, ymin, dx, dy, values } = grid;
  if (nx < 2 || ny < 2) return levels.map((level) => ({ level, lines: [] }));
  // Grid rows run from ymin with x fastest: the same order as vtkImageData's points, so no copy.
  const image = vtkImageData.newInstance({ origin: [xmin, ymin, 0], spacing: [dx, dy, 1], extent: [0, nx - 1, 0, ny - 1, 0, 0] });
  image.getPointData().setScalars(vtkDataArray.newInstance({ name: 'z', values, numberOfComponents: 1 }));
  const filter = vtkImageMarchingSquares.newInstance({ slicingMode: 2, mergePoints: true });
  filter.setInputData(image);
  const empty = (i: number, j: number): boolean => Number.isNaN(values[j * nx + i]);

  const contours = levels.map((level) => {
    filter.setContourValues([level]);
    filter.update();
    const out = filter.getOutputData();
    const points = out.getPoints().getData() as Float32Array;
    const cells = out.getLines().getData() as Uint32Array;
    // Every cell is a segment, [2, a, b]; its midpoint lies inside the grid cell it came from.
    const segments: [number, number][] = [];
    for (let c = 0; c + 2 < cells.length; c += 3) {
      const [a, b] = [cells[c + 1], cells[c + 2]];
      const mx = (points[3 * a] + points[3 * b]) / 2;
      const my = (points[3 * a + 1] + points[3 * b + 1]) / 2;
      const i = Math.floor((mx - xmin) / dx);
      const j = Math.floor((my - ymin) / dy);
      if (!(i >= 0 && j >= 0 && i < nx - 1 && j < ny - 1)) continue;
      if (empty(i, j) || empty(i + 1, j) || empty(i, j + 1) || empty(i + 1, j + 1)) continue;
      segments.push([a, b]);
    }
    const lines = joinSegments(segments).map((ids) => ids.map((p): [number, number] => [points[3 * p], points[3 * p + 1]]));
    return { level, lines };
  });
  filter.delete();
  image.delete();
  return contours;
}

/** Chains segments that share point ids into polylines (each point joins at most two segments). */
export function joinSegments(segments: readonly [number, number][]): number[][] {
  const at = new Map<number, number[]>();
  segments.forEach(([a, b], k) => {
    for (const p of [a, b]) {
      const list = at.get(p);
      if (list) list.push(k);
      else at.set(p, [k]);
    }
  });
  const used = new Uint8Array(segments.length);
  const next = (p: number): number | undefined => at.get(p)?.find((k) => !used[k]);
  // Follows segments from point `from` through segment `k`, appending the points it reaches.
  const walk = (k: number | undefined, from: number, chain: number[]): void => {
    let p = from;
    while (k !== undefined) {
      used[k] = 1;
      const [a, b] = segments[k];
      p = a === p ? b : a;
      chain.push(p);
      k = next(p);
    }
  };
  const lines: number[][] = [];
  for (let k = 0; k < segments.length; k++) {
    if (used[k]) continue;
    const start = segments[k][0];
    const forward = [start];
    walk(k, start, forward);
    const backward: number[] = [];
    walk(next(start), start, backward);
    lines.push([...backward.reverse(), ...forward]);
  }
  return lines;
}
