export interface ZmapGrid {
  name: string;
  fieldWidth: number;
  nullValue: number;
  nx: number;
  ny: number;
  xmin: number;
  xmax: number;
  ymin: number;
  ymax: number;
  dx: number;
  dy: number;
  /** Row-major from the bottom-left: index = j * nx + i, row j = 0 at ymin. NaN for empty nodes. */
  values: Float32Array;
}

const NULL_REL_TOL = 1e-6;

function splitFields(line: string): string[] {
  return line.split(',').map((s) => s.trim());
}

function toNumber(field: string | undefined, what: string): number {
  const v = Number(field);
  if (field === undefined || field === '' || !Number.isFinite(v)) {
    throw new Error(`ZMAP: invalid ${what}: ${JSON.stringify(field)}`);
  }
  return v;
}

export function parseZmap(text: string): ZmapGrid {
  const lines = text.split(/\r?\n/);
  let k = 0;

  const nextHeaderLine = (): string => {
    while (k < lines.length) {
      const line = lines[k++].trim();
      if (line === '' || line.startsWith('!')) continue;
      return line;
    }
    throw new Error('ZMAP: unexpected end of header');
  };

  const nameLine = nextHeaderLine();
  if (!nameLine.startsWith('@')) {
    throw new Error(`ZMAP: expected '@' header line, got ${JSON.stringify(nameLine)}`);
  }
  const nameFields = splitFields(nameLine.slice(1));
  if ((nameFields[1] ?? '').toUpperCase() !== 'GRID') {
    throw new Error(`ZMAP: only GRID type is supported, got ${JSON.stringify(nameFields[1])}`);
  }
  const name = nameFields[0];

  const fmt = splitFields(nextHeaderLine());
  const fieldWidth = toNumber(fmt[0], 'field width');
  const nullValue = toNumber(fmt[1] || fmt[2], 'null value');

  // Rows (ny) come before columns (nx).
  const dims = splitFields(nextHeaderLine());
  const ny = toNumber(dims[0], 'row count');
  const nx = toNumber(dims[1], 'column count');
  const xmin = toNumber(dims[2], 'xmin');
  const xmax = toNumber(dims[3], 'xmax');
  const ymin = toNumber(dims[4], 'ymin');
  const ymax = toNumber(dims[5], 'ymax');
  if (!Number.isInteger(nx) || !Number.isInteger(ny) || nx < 2 || ny < 2) {
    throw new Error(`ZMAP: invalid grid size ${ny} rows x ${nx} columns`);
  }

  nextHeaderLine(); // transform line, unused
  if (nextHeaderLine() !== '@') {
    throw new Error("ZMAP: expected '@' closing the header");
  }

  const n = nx * ny;
  const values = new Float32Array(n);
  const nullTol = Math.abs(nullValue) * NULL_REL_TOL;
  // File order: column by column from xmin, each column from ymax down to ymin.
  let c = 0;
  for (; k < lines.length && c < n; k++) {
    const line = lines[k].trim();
    if (line === '' || line.startsWith('!')) continue;
    for (const tok of line.split(/[\s,]+/)) {
      if (tok === '') continue;
      if (c >= n) throw new Error(`ZMAP: more than ${n} values`);
      const v = Number(tok);
      if (Number.isNaN(v)) throw new Error(`ZMAP: invalid value ${JSON.stringify(tok)}`);
      const i = Math.floor(c / ny);
      const j = ny - 1 - (c % ny);
      values[j * nx + i] = Math.abs(v - nullValue) <= nullTol ? NaN : v;
      c++;
    }
  }
  if (c !== n) throw new Error(`ZMAP: expected ${n} values, got ${c}`);

  return {
    name,
    fieldWidth,
    nullValue,
    nx,
    ny,
    xmin,
    xmax,
    ymin,
    ymax,
    dx: (xmax - xmin) / (nx - 1),
    dy: (ymax - ymin) / (ny - 1),
    values,
  };
}
