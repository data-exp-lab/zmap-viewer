import { DEFAULT_EPT_SETTINGS } from '@data-exp-lab/remote';
import { describe, expect, it } from 'vitest';
import { eptSource } from './ept/source';
import { remoteSources } from './sources';

describe('remoteSources', () => {
  it('registers 3DEP lidar with the documented defaults', () => {
    expect(remoteSources).toContain(eptSource);
    expect(Object.fromEntries(eptSource.settingsSchema.map((f) => [f.key, f.default]))).toEqual(DEFAULT_EPT_SETTINGS);
  });
});
