import { describe, expect, it } from 'vitest';
import { setCondition } from './meshFilterEdit';

describe('setCondition', () => {
  it('adds, replaces in place and removes a column’s condition', () => {
    const one = setCondition(null, 'NAME', { property: 'NAME', values: ['a'] })!;
    const two = setCondition(one, 'DIP', { property: 'DIP', range: [1, null] })!;
    expect(setCondition(two, 'NAME', { property: 'NAME', values: ['b'] })).toEqual([
      { property: 'NAME', values: ['b'] },
      { property: 'DIP', range: [1, null] },
    ]);
    expect(setCondition(two, 'NAME', null)).toEqual([{ property: 'DIP', range: [1, null] }]);
  });

  it('drops a condition with nothing ticked or bounded, and an empty filter is null', () => {
    const one = setCondition(null, 'NAME', { property: 'NAME', values: ['a'] });
    expect(setCondition(one, 'NAME', { property: 'NAME', values: [] })).toBeNull();
    expect(setCondition(null, 'DIP', { property: 'DIP', range: [null, null] })).toBeNull();
  });
});
