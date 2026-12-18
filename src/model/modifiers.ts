/** Modifiers in the document (`doc.modifiers`). Each function returns the changes to apply. */
import type { Change, Modifier, ViewerDocument } from './document';
import { newScript } from './scripts';

/** An id for a new modifier's output from its name: unused by modifiers and layers. */
export function modifierId(doc: ViewerDocument, label: string, taken: Iterable<string> = []): string {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^[_-]+|[_-]+$/g, '')
      .slice(0, 56) || 'modifier';
  const used = new Set([...Object.keys(doc.modifiers), ...taken]);
  const clash = (id: string): boolean => used.has(id) || Object.keys(doc.layers).some((l) => l === id || l.startsWith(`${id}:`));
  let id = base;
  for (let n = 2; clash(id); n++) id = `${base}_${n}`;
  return id;
}

export function newModifier(doc: ViewerDocument, m: Modifier, taken: Iterable<string> = []): { id: string; changes: Change[] } {
  const id = modifierId(doc, m.label, taken);
  return { id, changes: [{ path: ['modifiers', id], value: m }] };
}

export function setModifier(doc: ViewerDocument, id: string, patch: Partial<Modifier>): Change[] {
  const m = doc.modifiers[id];
  return m ? Object.entries(patch).map(([k, v]) => ({ path: ['modifiers', id, k], value: v })) : [];
}

export function deleteModifier(doc: ViewerDocument, id: string): Change[] {
  if (!(id in doc.modifiers)) return [];
  const { [id]: _, ...rest } = doc.modifiers;
  return [{ path: ['modifiers'], value: rest }];
}

/** Another modifier with the same query (the same script, if it has one) and inputs: to point at other tables. */
export function duplicateModifier(doc: ViewerDocument, id: string, taken: Iterable<string> = []): { id: string; changes: Change[] } | null {
  const m = doc.modifiers[id];
  return m ? newModifier(doc, structuredClone({ ...m, label: `${m.label} copy` }), taken) : null;
}

/** Moves a modifier's own query into a new script of its language that it then uses, so other modifiers can use it too. */
export function queryToScript(doc: ViewerDocument, id: string): { script: string; changes: Change[] } | null {
  const m = doc.modifiers[id];
  if (!m || m.script !== null) return null;
  const { id: script, changes } = newScript(doc, m.op, m.query, m.label);
  return { script, changes: [...changes, { path: ['modifiers', id, 'script'], value: script }, { path: ['modifiers', id, 'query'], value: '' }] };
}

/** Which modifiers use a script. */
export function modifiersUsing(doc: ViewerDocument, script: string): string[] {
  return Object.entries(doc.modifiers)
    .filter(([, m]) => m.script === script)
    .map(([id]) => id);
}
