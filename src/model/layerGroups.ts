/**
 * Groups a person makes in the layer list (`doc.groups`): a layer is in at most one, and a group
 * is never empty. Each function returns the changes to apply.
 */
import type { Change, LayerGroup, ViewerDocument } from './document';
import { freeNumber } from './ids';

export function groupOf(doc: ViewerDocument, layerId: string): LayerGroup | undefined {
  return doc.groups.find((g) => g.layers.includes(layerId));
}

function nextId(doc: ViewerDocument): string {
  const ids = new Set(doc.groups.map((g) => g.id));
  return `group_${freeNumber((n) => `group_${n}`, ids, doc.groups.length + 1)}`;
}

/** The name a new group is offered: Group 1, Group 2, … */
export function nextGroupLabel(doc: ViewerDocument): string {
  const labels = new Set(doc.groups.map((g) => g.label));
  return `Group ${freeNumber((n) => `Group ${n}`, labels, doc.groups.length + 1)}`;
}

/** Puts `layers` in a new group, last in the list, taking them out of any other. */
export function groupLayers(doc: ViewerDocument, layers: readonly string[], label?: string): { changes: Change[]; id: string | null } {
  const ids = [...new Set(layers)].filter((id) => id in doc.layers);
  if (ids.length === 0) return { changes: [], id: null };
  const taken = new Set(ids);
  const id = nextId(doc);
  const rest = doc.groups.map((g) => ({ ...g, layers: g.layers.filter((l) => !taken.has(l)) }));
  const group: LayerGroup = { id, label: label?.trim().slice(0, 200) || nextGroupLabel(doc), layers: ids };
  const groups = [...rest, group].filter((g) => g.layers.length > 0);
  return { changes: [{ path: ['groups'], value: groups }], id };
}

/** Removes groups; their layers stay, ungrouped. */
export function ungroup(doc: ViewerDocument, groupIds: readonly string[]): Change[] {
  const gone = new Set(groupIds);
  if (!doc.groups.some((g) => gone.has(g.id))) return [];
  return [{ path: ['groups'], value: doc.groups.filter((g) => !gone.has(g.id)) }];
}

export function renameGroup(doc: ViewerDocument, groupId: string, label: string): Change[] {
  const name = label.trim().slice(0, 200);
  if (!name || !doc.groups.some((g) => g.id === groupId)) return [];
  return [{ path: ['groups'], value: doc.groups.map((g) => (g.id === groupId ? { ...g, label: name } : g)) }];
}

/** Takes layers out of whatever group holds them; groups left empty go. */
export function removeFromGroups(doc: ViewerDocument, layers: readonly string[]): Change[] {
  const out = new Set(layers);
  if (!doc.groups.some((g) => g.layers.some((l) => out.has(l)))) return [];
  return [{ path: ['groups'], value: doc.groups.map((g) => ({ ...g, layers: g.layers.filter((l) => !out.has(l)) })).filter((g) => g.layers.length > 0) }];
}

/** The groups whose every layer is selected. */
export function selectedGroups(doc: ViewerDocument): LayerGroup[] {
  const sel = new Set(doc.selectedLayers);
  return doc.groups.filter((g) => g.layers.every((l) => sel.has(l)));
}
