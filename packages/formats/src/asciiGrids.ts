/**
 * Grid formats other than ZMAP that hold a height field on a regular grid: ESRI ASCII grids
 * (`.asc`) and Surfer grids (`.grd`: Surfer 6 text, Surfer 6 binary and Surfer 7 binary). None
 * carries a CRS; a `.prj` beside the file, or the layout, says which one.
 */
import type { RegularGrid } from './grid.ts';
import { MAX_SURFACE_NODES } from './gridSurface.ts';

function checkSize(what: string, nx: number, ny: number): void {
  if (!Number.isInteger(nx) || !Number.isInteger(ny) || nx < 2 || ny < 2) throw new Error(`${what}: the grid must be at least 2 x 2 nodes, got ${nx} x ${ny}`);
  if (nx * ny > MAX_SURFACE_NODES) throw new Error(`${what}: ${nx} x ${ny} nodes is more than ${MAX_SURFACE_NODES}`);
}

/**
 * An ESRI ASCII grid: a header of `ncols`, `nrows`, `xllcorner` or `xllcenter`, `yllcorner` or
 * `yllcenter`, `cellsize` (or GDAL's `dx` and `dy`) and an optional `NODATA_value`, then the rows
 * from the top. Nodes are at cell centers.
 */
export function parseEsriAscii(text: string): RegularGrid {
  const tokens = text.split(/\s+/).filter(Boolean);
  const header = new Map<string, string>();
  let k = 0;
  while (k + 1 < tokens.length && /^[a-z_]+$/i.test(tokens[k])) {
    header.set(tokens[k].toLowerCase(), tokens[k + 1]);
    k += 2;
  }
  const num = (key: string): number | undefined => {
    const v = header.get(key);
    if (v === undefined) return undefined;
    const n = Number(v);
    if (!Number.isFinite(n)) throw new Error(`ESRI ASCII grid: ${key} is not a number (${v})`);
    return n;
  };
  const nx = num('ncols');
  const ny = num('nrows');
  if (nx === undefined || ny === undefined) throw new Error('ESRI ASCII grid: ncols and nrows are required');
  checkSize('ESRI ASCII grid', nx, ny);
  const dx = num('dx') ?? num('cellsize');
  const dy = num('dy') ?? num('cellsize');
  if (dx === undefined || dy === undefined || !(dx > 0) || !(dy > 0)) throw new Error('ESRI ASCII grid: cellsize (or dx and dy) must be positive');
  const xc = num('xllcenter');
  const yc = num('yllcenter');
  const xl = num('xllcorner');
  const yl = num('yllcorner');
  const xmin = xc ?? (xl !== undefined ? xl + dx / 2 : undefined);
  const ymin = yc ?? (yl !== undefined ? yl + dy / 2 : undefined);
  if (xmin === undefined || ymin === undefined) throw new Error('ESRI ASCII grid: xllcorner/yllcorner (or xllcenter/yllcenter) are required');
  const nodata = num('nodata_value');
  const n = nx * ny;
  if (tokens.length - k < n) throw new Error(`ESRI ASCII grid: expected ${n} values for ${nx} x ${ny}, got ${tokens.length - k}`);
  const values = new Float32Array(n);
  for (let row = 0; row < ny; row++) {
    const j = ny - 1 - row;
    for (let i = 0; i < nx; i++) {
      const v = Number(tokens[k++]);
      values[j * nx + i] = !Number.isFinite(v) || v === nodata ? NaN : v;
    }
  }
  return { nx, ny, xmin, ymin, dx, dy, values };
}

/** Surfer marks empty nodes with 1.70141e38 (or anything larger); a little less, as a float32 may round down. */
const SURFER_BLANK = 1.7e38;

/** A Surfer grid, by its first four bytes: `DSAA` text, `DSBB` Surfer 6 binary or `DSRB` Surfer 7 binary. */
export function parseSurfer(bytes: ArrayBuffer): RegularGrid {
  const tag = new TextDecoder().decode(new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength)));
  if (tag === 'DSAA') return parseSurferText(new TextDecoder().decode(bytes));
  if (tag === 'DSBB') return parseSurfer6Binary(bytes);
  if (tag === 'DSRB') return parseSurfer7(bytes);
  throw new Error('not a Surfer grid (it starts with neither DSAA, DSBB nor DSRB)');
}

/** Surfer grids are node-registered: the first node is at (xlo, ylo), the last at (xhi, yhi). */
function surferGrid(nx: number, ny: number, xlo: number, xhi: number, ylo: number, yhi: number, values: Float32Array): RegularGrid {
  if (![xlo, xhi, ylo, yhi].every(Number.isFinite) || !(xhi > xlo) || !(yhi > ylo)) throw new Error('Surfer grid: the extent is empty or not finite');
  for (let k = 0; k < values.length; k++) if (!(Math.abs(values[k]) < SURFER_BLANK)) values[k] = NaN;
  return { nx, ny, xmin: xlo, ymin: ylo, dx: (xhi - xlo) / (nx - 1), dy: (yhi - ylo) / (ny - 1), values };
}

function parseSurferText(text: string): RegularGrid {
  const t = text.split(/\s+/).filter(Boolean);
  const [nx, ny, xlo, xhi, ylo, yhi] = [1, 2, 3, 4, 5, 6].map((k) => Number(t[k]));
  checkSize('Surfer grid', nx, ny);
  const n = nx * ny;
  const start = 9;
  if (t.length - start < n) throw new Error(`Surfer grid: expected ${n} values for ${nx} x ${ny}, got ${Math.max(0, t.length - start)}`);
  // Rows run from ylo up, which is the grid's own order.
  const values = new Float32Array(n);
  for (let k = 0; k < n; k++) values[k] = Number(t[start + k]);
  return surferGrid(nx, ny, xlo, xhi, ylo, yhi, values);
}

function parseSurfer6Binary(bytes: ArrayBuffer): RegularGrid {
  const v = new DataView(bytes);
  if (bytes.byteLength < 56) throw new Error('Surfer grid: the header is cut short');
  const nx = v.getInt16(4, true);
  const ny = v.getInt16(6, true);
  checkSize('Surfer grid', nx, ny);
  const [xlo, xhi, ylo, yhi] = [8, 16, 24, 32].map((o) => v.getFloat64(o, true));
  const n = nx * ny;
  if (bytes.byteLength < 56 + 4 * n) throw new Error(`Surfer grid: expected ${n} values for ${nx} x ${ny}`);
  const values = new Float32Array(n);
  for (let k = 0; k < n; k++) values[k] = v.getFloat32(56 + 4 * k, true);
  return surferGrid(nx, ny, xlo, xhi, ylo, yhi, values);
}

/** Surfer 7: tagged sections (a tag and a length, 4 bytes each); the GRID section, then DATA. */
function parseSurfer7(bytes: ArrayBuffer): RegularGrid {
  const v = new DataView(bytes);
  const tagAt = (o: number): string => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  let o = 0;
  let geometry: { nx: number; ny: number; xll: number; yll: number; dx: number; dy: number; blank: number } | null = null;
  while (o + 8 <= bytes.byteLength) {
    const tag = tagAt(o);
    const size = v.getInt32(o + 4, true);
    const body = o + 8;
    if (size < 0 || body + size > bytes.byteLength) throw new Error(`Surfer grid: section ${tag} runs past the end of the file`);
    if (tag === 'GRID') {
      if (size < 72) throw new Error('Surfer grid: the GRID section is cut short');
      const ny = v.getInt32(body, true);
      const nx = v.getInt32(body + 4, true);
      const [xll, yll, dx, dy] = [8, 16, 24, 32].map((k) => v.getFloat64(body + k, true));
      if (v.getFloat64(body + 56, true) !== 0) throw new Error('Surfer grid: rotated grids are not supported');
      geometry = { nx, ny, xll, yll, dx, dy, blank: v.getFloat64(body + 64, true) };
    } else if (tag === 'DATA') {
      if (!geometry) throw new Error('Surfer grid: DATA comes before GRID');
      const { nx, ny, xll, yll, dx, dy, blank } = geometry;
      checkSize('Surfer grid', nx, ny);
      const n = nx * ny;
      if (size < 8 * n) throw new Error(`Surfer grid: expected ${n} values for ${nx} x ${ny}`);
      const values = new Float32Array(n);
      for (let k = 0; k < n; k++) {
        const z = v.getFloat64(body + 8 * k, true);
        values[k] = z === blank ? NaN : z;
      }
      return surferGrid(nx, ny, xll, xll + (nx - 1) * dx, yll, yll + (ny - 1) * dy, values);
    }
    o = body + size;
  }
  throw new Error('Surfer grid: no DATA section');
}
