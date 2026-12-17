import { DocumentError, emptyDocument, validateDocument, type Change, type ViewerDocument } from './document';

/** Who made a change, so a listener can skip its own changes (and sync does not echo them back). */
export type Origin = string;

export type DocumentListener = (doc: ViewerDocument, prev: ViewerDocument, changes: Change[], origin: Origin) => void;

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

function setIn(node: unknown, path: string[], value: unknown, at: string[]): unknown {
  if (path.length === 0) return value;
  if (typeof node !== 'object' || node === null || Array.isArray(node)) {
    throw new DocumentError(`${at.join('.') || 'document'}: cannot set a key inside a non-object`);
  }
  const [key, ...rest] = path;
  const obj = node as Record<string, unknown>;
  if (rest.length > 0 && !(key in obj)) throw new DocumentError(`${[...at, key].join('.')}: no such key`);
  return { ...obj, [key]: setIn(obj[key], rest, value, [...at, key]) };
}

/**
 * Holds one viewer document. Updates are immutable: unchanged branches keep their identity, so
 * listeners can compare old and new cheaply. Every update is validated as a whole; an invalid one
 * throws and changes nothing.
 */
export class DocumentStore {
  private current: ViewerDocument;
  private listeners = new Set<DocumentListener>();

  constructor(doc: ViewerDocument = emptyDocument()) {
    this.current = validateDocument(doc);
  }

  get doc(): ViewerDocument {
    return this.current;
  }

  /** Applies `changes` in order and returns those that changed something. */
  apply(changes: Change[], origin: Origin): Change[] {
    let next: unknown = this.current;
    const effective: Change[] = [];
    for (const change of changes) {
      const before = change.path.reduce<unknown>((n, k) => (n as Record<string, unknown> | undefined)?.[k], next);
      if (same(before, change.value)) continue;
      next = setIn(next, change.path, structuredClone(change.value), []);
      effective.push({ path: [...change.path], value: change.value });
    }
    if (effective.length === 0) return effective;
    this.commit(validateDocument(next), effective, origin);
    return effective;
  }

  set(path: string[], value: unknown, origin: Origin): void {
    this.apply([{ path, value }], origin);
  }

  replace(doc: ViewerDocument, origin: Origin): void {
    const next = validateDocument(structuredClone(doc));
    this.commit(next, [{ path: [], value: next }], origin);
  }

  subscribe(listener: DocumentListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private commit(next: ViewerDocument, changes: Change[], origin: Origin): void {
    const prev = this.current;
    this.current = next;
    for (const l of [...this.listeners]) l(next, prev, changes, origin);
  }
}
