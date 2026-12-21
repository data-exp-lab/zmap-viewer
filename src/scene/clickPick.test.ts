import { describe, expect, it, vi } from 'vitest';
import { clickTarget } from './clickPick';
import type { SceneEngine } from './engine';

function engine(hole: string | null, point: boolean, mesh: boolean) {
  return {
    pickHole: vi.fn<SceneEngine['pickHole']>(() => hole),
    pickPoint: vi.fn<SceneEngine['pickPoint']>(async () => (point ? { layer: 'p', index: 3, x: 0, y: 0, z: 0 } : null)),
    pick: vi.fn<SceneEngine['pick']>(async () => (mesh ? { kind: 'mesh', layer: 'm', row: 7, feature: 0, x: 0, y: 0, z: 0 } : null)),
  };
}

describe('clickTarget', () => {
  it('gives a hole near the pointer, whatever mesh is under it', async () => {
    const e = engine('h', true, true);
    expect(await clickTarget(e, 1, 2)).toEqual({ kind: 'hole', id: 'h' });
    expect(e.pickPoint).not.toHaveBeenCalled();
    expect(e.pick).not.toHaveBeenCalled();
  });

  it('then a point, then a mesh', async () => {
    expect(await clickTarget(engine(null, true, true), 1, 2)).toEqual({ kind: 'point', layer: 'p', index: 3 });
    expect(await clickTarget(engine(null, false, true), 1, 2)).toEqual({ kind: 'mesh', layer: 'm', row: 7 });
    expect(await clickTarget(engine(null, false, false), 1, 2)).toBeNull();
  });
});
