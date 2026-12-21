import { describe, expect, it } from 'vitest';
import { HOLE_SCHEMAS, type RegularGrid } from '@data-exp-lab/formats';
import type { ColumnTable } from '@data-exp-lab/tables';
import { openFiles, type FileTarget } from './openFiles';

const NULL = '0.1000000E+31';
// A 3 x 2 synthetic ZMAP grid.
const zmap = [
  '! synthetic',
  '@SYNTH, GRID, 3',
  `        15, ${NULL},    , 4, 1`,
  '         2,          3,  0.0,  200.0,  0.0,  100.0',
  '       0.0, 0.0, 0.0',
  '@',
  ['1.0', '2.0', '3.0'].map((s) => s.padStart(15)).join(''),
  ['4.0', '5.0', '6.0'].map((s) => s.padStart(15)).join(''),
  '',
].join('\n');

function target(taken: string[] = []) {
  const done = { tables: [] as [string, ColumnTable][], holes: [] as [string, string[], string][], surfaces: [] as [string, RegularGrid][] };
  const t: FileTarget = {
    holeSchemas: HOLE_SCHEMAS,
    taken: new Set(taken),
    putTable: (id, _label, table) => done.tables.push([id, table]),
    putHoles: (id, _label, files, schema) => {
      done.holes.push([id, files.map((f) => f.name), schema]);
      return { summary: '2 holes from 2 files.', warnings: [] };
    },
    putSurface: (id, _label, _color, grid) => done.surfaces.push([id, grid]),
    sceneCrs: null,
  };
  return { t, done };
}

describe('openFiles', () => {
  it('makes hole tables a schema knows one hole set, other tables tables, and ZMAP grids surfaces', async () => {
    const { t, done } = target(['other']);
    const said = await openFiles(
      [
        new File(['API,UTM_X,UTM_Y,TD,ELEV_FT\n1,10,20,100,500\n'], 'COLLAR.csv'),
        new File(['api,fmtop,fmbase,LITHOLOGY\n1,0,100,Shale\n'], 'GEOL.csv'),
        new File(['a,b\n1,2\n'], 'Other.csv'),
        new File([zmap], 'top.txt'),
        new File(['PROJCS[]'], 'grid.prj'),
        new File(['not a grid'], 'notes.dat'),
      ],
      t,
    );
    expect(done.holes).toEqual([['isgs_geostorm', ['COLLAR.csv', 'GEOL.csv'], 'isgs-geostorm']]);
    expect(done.tables.map(([id, table]) => [id, table.rows])).toEqual([['other_2', 1]]);
    expect(done.surfaces.map(([id, g]) => [id, g.nx, g.ny])).toEqual([['top', 3, 2]]);
    expect(said.some((s) => s.startsWith('grid.prj: not opened'))).toBe(true);
    expect(said.some((s) => s.startsWith('notes.dat: not a table or a grid'))).toBe(true);
  });
});
