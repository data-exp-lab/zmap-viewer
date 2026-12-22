import { describe, expect, it } from 'vitest';
import { ARCGIS_CORE_INTERVALS, findHoleSchema, HOLE_SCHEMAS, holeTableHeader, readHoleTables } from '@data-exp-lab/formats';
import { dbfBytes } from './__fixtures__/dbf.ts';
import { readHoleFiles } from './holeFiles.ts';

const files =
  (contents: Record<string, string | Uint8Array>) =>
  async (file: string): Promise<Response> =>
    file in contents ? new Response(contents[file] as BodyInit) : new Response(null, { status: 404 });

const HEADER = ['HoleID', 'FromFt', 'ToFt', 'Azimuth', 'Inclinatio', 'TopElevati', 'Easting', 'Northing', 'Descriptio'];
const ROWS = [
  ['A', '0', '10', '0', '0', '600', '300000', '4400000', 'clay'],
  ['A', '10', '30', '90', '-45', '600', '300000', '4400000', 'shale'],
];

describe('readHoleFiles', () => {
  it('gives the same holes for a table as CSV and as dBASE', async () => {
    const read = files({ 'h.csv': [HEADER, ...ROWS].map((r) => r.join(',')).join('\n'), 'h.dbf': dbfBytes(HEADER, ROWS) });
    const toLonLat = (x: Float64Array, y: Float64Array) => {
      x.fill(-89);
      y.fill(40);
    };
    const [csv, dbf] = await Promise.all(
      ['h.csv', 'h.dbf'].map(async (f) => {
        const { tables } = await readHoleFiles([f], read);
        expect(findHoleSchema(HOLE_SCHEMAS, tables.map(holeTableHeader))).toBe(ARCGIS_CORE_INTERVALS);
        return readHoleTables(tables, { schema: ARCGIS_CORE_INTERVALS, toLonLat });
      }),
    );
    expect(dbf).toEqual(csv);
    expect(dbf.holes[0].path).toBeDefined();
  });

  it('decodes with the .cpg and returns the .prj', async () => {
    const read = files({
      'h.dbf': dbfBytes(['hole', 'note'], [['A', 'caf\u00e9']], 'latin1'),
      'h.cpg': 'windows-1252',
      'h.prj': " GEOGCS['x'] ",
    });
    const { tables, prjs } = await readHoleFiles(['h.prj', 'h.dbf', 'h.cpg'], read);
    expect(tables).toEqual([{ name: 'h.dbf', header: ['hole', 'note'], rows: [['A', 'caf\u00e9']] }]);
    expect(prjs).toEqual(['GEOGCS["x"]']);
  });

  it('refuses a sidecar with no table, and names the file that fails', async () => {
    const read = files({ 'h.dbf': new Uint8Array(4) });
    await expect(readHoleFiles(['other.prj', 'h.dbf'], read)).rejects.toThrow('other.prj: no .dbf');
    await expect(readHoleFiles(['h.dbf'], read)).rejects.toThrow('h.dbf: dBASE file is truncated');
    await expect(readHoleFiles(['gone.dbf'], read)).rejects.toThrow('gone.dbf: HTTP 404');
  });
});
