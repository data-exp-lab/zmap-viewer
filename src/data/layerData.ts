import type { LayerKind } from '@data-exp-lab/layers';

/**
 * Layers, wherever their data comes from. Every layer has a kind, which decides how it is drawn
 * and what its document entry holds, and an origin, which only says where its data came from.
 * The document never records the origin: a saved view applies to whatever layers a viewer has.
 */
export type LayerOrigin =
  /** A surface or image of the loaded dataset. */
  | 'dataset'
  /** A remote source, fetched for the current view. */
  | 'remote'
  /** Shipped with the viewer: the state and county lines. */
  | 'bundled'
  /** Put in at run time (SceneEngine.putLayer): from Python, a file, or an analysis. */
  | 'put'
  /** Kept from a remote fetch: the document says what to fetch again (`fetched`). */
  | 'fetched'
  /** Made by a modifier (`modifiers` in the document) from other items. */
  | 'derived';

export interface LayerInfo {
  id: string;
  label: string;
  kind: LayerKind;
  origin: LayerOrigin;
  /** A surface's unit color, `#rrggbb`. */
  color?: string;
  /** Where the data came from, for credit. */
  attribution?: string;
  /** Layers listed together, such as the holes of one hole set: picking the group picks them all. */
  group?: { id: string; label: string };
}
