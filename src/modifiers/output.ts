/** Turning a modifier's result table into what it is made as. */
import { cellValue, type ColumnTable } from '@data-exp-lab/tables';

const quote = (v: string): string => (/[",\r\n]/.test(v) || v !== v.trim() ? `"${v.replaceAll('"', '""')}"` : v);

/** The table as CSV text, for readers that take CSV (holes); missing values are empty. */
export function tableToCsv(table: ColumnTable): string {
  const lines = [table.columns.map((c) => quote(c.name)).join(',')];
  for (let r = 0; r < table.rows; r++) {
    lines.push(
      table.columns
        .map((c) => {
          const v = cellValue(c, r);
          return v === null ? '' : typeof v === 'number' ? String(v) : quote(v);
        })
        .join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}

/**
 * The table with longitude and latitude columns added from its x and y, projected with `toLonLat`
 * (in place on copies). Returns the names of the added columns, for reading points by.
 */
export function withLonLat(
  table: ColumnTable,
  x: string,
  y: string,
  toLonLat: (x: Float64Array, y: Float64Array) => void,
): { table: ColumnTable; lon: string; lat: string } {
  const cx = table.columns.find((c) => c.name === x);
  const cy = table.columns.find((c) => c.name === y);
  if (cx?.type !== 'number' || cy?.type !== 'number') throw new Error(`x and y (${x}, ${y}) must be number columns`);
  const lon = Float64Array.from(cx.values);
  const lat = Float64Array.from(cy.values);
  toLonLat(lon, lat);
  const names = new Set(table.columns.map((c) => c.name));
  let lonName = 'lon';
  let latName = 'lat';
  for (let n = 2; names.has(lonName) || names.has(latName); n++) [lonName, latName] = [`lon_${n}`, `lat_${n}`];
  return {
    table: { ...table, columns: [...table.columns, { name: lonName, type: 'number', values: lon }, { name: latName, type: 'number', values: lat }] },
    lon: lonName,
    lat: latName,
  };
}
