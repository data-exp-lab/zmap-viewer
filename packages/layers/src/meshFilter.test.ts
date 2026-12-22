import { describe, expect, it } from 'vitest';
import type { ColumnTable } from '@data-exp-lab/tables';
import { meshFilter, type MeshCondition } from './meshFilter.ts';

const table: ColumnTable = {
  rows: 5,
  columns: [
    { name: 'NAME', type: 'category', codes: Int32Array.of(0, 1, 2, -1, 0), categories: ['North', 'South', 'East'] },
    { name: 'DIP', type: 'number', values: Float64Array.of(10, 45, 70, NaN, 90) },
  ],
};
const shown = (filter: MeshCondition[] | null): number[] => [0, 1, 2, 3, 4].filter(meshFilter(filter, table).keeps);

describe('meshFilter', () => {
  it('shows everything with no filter or no conditions', () => {
    expect(shown(null)).toEqual([0, 1, 2, 3, 4]);
    expect(shown([])).toEqual([0, 1, 2, 3, 4]);
  });

  it('keeps the categories listed', () => {
    expect(shown([{ property: 'NAME', values: ['North', 'East'] }])).toEqual([0, 2, 4]);
    expect(shown([{ property: 'NAME', values: ['Nowhere'] }])).toEqual([]);
    expect(shown([{ property: 'NAME', values: [] }])).toEqual([]);
  });

  it('keeps a range, ends included, with either end open', () => {
    expect(shown([{ property: 'DIP', range: [45, 70] }])).toEqual([1, 2]);
    expect(shown([{ property: 'DIP', range: [45, null] }])).toEqual([1, 2, 4]);
    expect(shown([{ property: 'DIP', range: [null, 45] }])).toEqual([0, 1]);
    expect(shown([{ property: 'DIP', range: [null, null] }])).toEqual([0, 1, 2, 3, 4]);
    expect(shown([{ property: 'DIP', range: [70, 45] }])).toEqual([]);
  });

  it('needs every condition to hold', () => {
    expect(shown([{ property: 'NAME', values: ['North', 'South'] }, { property: 'DIP', range: [40, null] }])).toEqual([1, 4]);
  });

  it('matches everything on a column the table does not have, or of another type, and names it', () => {
    const filter: MeshCondition[] = [
      { property: 'GONE', values: ['a'] },
      { property: 'NAME', range: [0, 1] },
      { property: 'DIP', values: ['10'] },
      { property: 'DIP', range: [80, null] },
    ];
    expect(shown(filter)).toEqual([4]);
    expect(meshFilter(filter, table).unknown).toEqual(['GONE', 'NAME', 'DIP']);
    expect(meshFilter(filter, null).keeps(0)).toBe(true);
  });
});
