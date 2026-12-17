import type { Change, LayerSettings } from './document';

/** How a click changes the selection: plain, with Ctrl/Cmd, or with Shift. */
export type SelectMode = 'replace' | 'toggle' | 'range';

/**
 * The selection after clicking `id`. `order` is the list as shown; a range runs from the last
 * layer picked to `id` and adds to the selection. The last id is the one being looked at.
 */
export function selectLayers(selected: readonly string[], order: readonly string[], id: string, mode: SelectMode): string[] {
  if (mode === 'replace') return [id];
  if (mode === 'toggle') return selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id];
  const anchor = selected.at(-1);
  const from = anchor === undefined ? -1 : order.indexOf(anchor);
  const to = order.indexOf(id);
  if (from < 0 || to < 0) return [id];
  const step = to >= from ? 1 : -1;
  const range: string[] = [];
  for (let k = from; k !== to + step; k += step) range.push(order[k]);
  return [...selected.filter((s) => !range.includes(s)), ...range];
}

/**
 * The selection after clicking a group of layers (a hole set): plain picks just the group; Ctrl/Cmd
 * takes the group out if all of it is picked and adds it otherwise. The group's last id ends up last.
 */
export function selectGroup(selected: readonly string[], ids: readonly string[], mode: Exclude<SelectMode, 'range'>): string[] {
  if (mode === 'replace') return [...ids];
  const group = new Set(ids);
  const rest = selected.filter((s) => !group.has(s));
  const all = selected.length - rest.length === group.size;
  return all ? rest : [...rest, ...ids];
}

/** A field whose value differs among the selected layers. */
export const MIXED = Symbol('mixed');

/** A setting the selected layers all have, with their common value or {@link MIXED}. */
export interface SharedField {
  key: string;
  value: unknown;
}

/** The settings every one of `layers` has, in the first one's order. */
export function sharedFields(layers: readonly LayerSettings[]): SharedField[] {
  if (layers.length === 0) return [];
  const keys = Object.keys(layers[0]).filter((k) => k !== 'kind' && layers.every((l) => k in l));
  return keys.map((key) => {
    const values = layers.map((l) => (l as unknown as Record<string, unknown>)[key]);
    return { key, value: values.every((v) => v === values[0]) ? values[0] : MIXED };
  });
}

/** Sets one setting on each of `ids`. */
export function setOnLayers(ids: readonly string[], key: string, value: unknown): Change[] {
  return ids.map((id) => ({ path: ['layers', id, key], value }));
}
