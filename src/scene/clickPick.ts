/** What a click in the scene is on: a hole near the pointer wins, then a point, then a mesh. */
import type { SceneEngine } from './engine';

export type ClickTarget =
  | { kind: 'hole'; id: string }
  | { kind: 'point'; layer: string; index: number }
  | { kind: 'mesh'; layer: string; row: number };

export async function clickTarget(engine: Pick<SceneEngine, 'pickHole' | 'pickPoint' | 'pick'>, px: number, py: number): Promise<ClickTarget | null> {
  const hole = engine.pickHole(px, py);
  if (hole) return { kind: 'hole', id: hole };
  const point = await engine.pickPoint(px, py);
  if (point) return { kind: 'point', layer: point.layer, index: point.index };
  const hit = await engine.pick(px, py);
  return hit?.kind === 'mesh' ? { kind: 'mesh', layer: hit.layer, row: hit.row } : null;
}
