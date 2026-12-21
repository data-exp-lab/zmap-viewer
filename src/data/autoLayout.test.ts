import { describe, expect, it } from 'vitest';
import { formatZmap } from '../../scripts/lib/synthetic.ts';
import { isCandidateFile, resolveLayout } from './autoLayout.ts';
import { validateLayout } from './layout.ts';
import { PALETTE } from './palette.ts';

/** A 3 x 2 grid with every node at `z`, except one empty node. */
function grid(z: number): string {
  return formatZmap({
    name: 'T',
    fieldWidth: 15,
    nullValue: 1e31,
    nx: 3,
    ny: 2,
    xmin: 0,
    xmax: 20,
    ymin: 0,
    ymax: 10,
    dx: 10,
    dy: 10,
    values: new Float32Array([z, z, z, z, z, NaN]),
  });
}

const source = { gridDir: 'grids', prjPath: 'p.prj' };
const file = (name: string, z: number) => ({ name, text: grid(z) });

describe('resolveLayout', () => {
  const files = [file('c_deep', -300), file('a_shallow', 100), file('b_mid', -50), file('d_deeper', -900)];

  it('orders shuffled files shallowest first, ignoring empty nodes', async () => {
    const { layout } = await resolveLayout(source, files);
    expect(layout.surfaces.map((s) => s.file)).toEqual(['a_shallow', 'b_mid', 'c_deep', 'd_deeper']);
    expect(layout.gridDir).toBe('grids');
    expect(layout.prjPath).toBe('p.prj');
  });

  it('breaks ties by file name', async () => {
    const { layout } = await resolveLayout(source, [file('b', 1), file('a', 1)]);
    expect(layout.surfaces.map((s) => s.file)).toEqual(['a', 'b']);
  });

  it('labels with the file name without extension, and colors in display order', async () => {
    const { layout } = await resolveLayout(source, [file('Zeta.zmap', -2), file('alpha.dat', -1)]);
    expect(layout.surfaces.map((s) => s.label)).toEqual(['alpha', 'Zeta']);
    expect(layout.surfaces.map((s) => s.color)).toEqual([PALETTE[0], PALETTE[1]]);
    expect(layout.surfaces.map((s) => s.file)).toEqual(['alpha.dat', 'Zeta.zmap']);
  });

  it('cycles the palette', async () => {
    const many = Array.from({ length: PALETTE.length + 1 }, (_, k) => file(`s${k}`, -k));
    const { layout } = await resolveLayout(source, many);
    expect(layout.surfaces[PALETTE.length].color).toBe(PALETTE[0]);
  });

  it('cleans ids and numbers collisions in file-name order', async () => {
    const { layout } = await resolveLayout(source, [file('Top-A', 3), file('top a', 2), file('top_a', 1), file('---', 0)]);
    const byFile = Object.fromEntries(layout.surfaces.map((s) => [s.file, s.id]));
    expect(byFile).toEqual({ '---': 'surface', 'Top-A': 'top_a', 'top a': 'top_a_2', top_a: 'top_a_3' });
  });

  it('skips and reports files that do not parse', async () => {
    const { layout, skipped } = await resolveLayout(source, [...files, { name: 'notes.txt', text: 'hello' }]);
    expect(layout.surfaces).toHaveLength(4);
    expect(skipped).toHaveLength(1);
    expect(skipped[0].name).toBe('notes.txt');
    expect(skipped[0].error).toMatch(/not a grid/);
  });

  it('throws when nothing parses', async () => {
    await expect(resolveLayout(source, [{ name: 'notes.txt', text: 'hello' }])).rejects.toThrow(/no grid files.*notes\.txt/s);
    await expect(resolveLayout(source, [])).rejects.toThrow(/no grid files/);
  });

  it('produces a layout that passes validateLayout, without z-order', async () => {
    const { layout } = await resolveLayout(source, files);
    expect(() => validateLayout(layout, 'x')).not.toThrow();
    expect(layout.surfaces.every((s) => !('z-order' in s))).toBe(true);
  });

  it('keeps data entries, and their ids from surfaces', async () => {
    const data = [{ id: 'a_shallow', label: 'Samples', type: 'point-table', files: ['points/s.csv'] }];
    const { layout } = await resolveLayout({ ...source, data }, files);
    expect(layout.data).toEqual(data);
    expect(layout.surfaces.find((s) => s.file === 'a_shallow')?.id).toBe('a_shallow_2');
  });
});

describe('isCandidateFile', () => {
  it.each([
    ['grid_1', true],
    ['grid.zmap', true],
    ['.hidden', false],
    ['x.prj', false],
    ['X.PRJ', false],
    ['layout.json', false],
    ['top.tif.aux.xml', false],
    ['top.tfw', false],
    ['top.asc', true],
  ])('%s', (name, want) => {
    expect(isCandidateFile(name)).toBe(want);
  });
});
