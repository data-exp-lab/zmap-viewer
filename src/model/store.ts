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
  // Only undo sets a key to undefined (JSON has no undefined): the key was not there before.
  if (rest.length === 0 && value === undefined) {
    const { [key]: _gone, ...kept } = obj;
    return kept;
  }
  return { ...obj, [key]: setIn(obj[key], rest, value, [...at, key]) };
}

const valueAt = (doc: unknown, path: readonly string[]): unknown => path.reduce<unknown>((n, k) => (n as Record<string, unknown> | undefined)?.[k], doc);

/** One step of undo: what to set to go back, and to go forward again. */
export interface HistoryEntry {
  id: number;
  origin: Origin;
  /** Set for a group: what it was, for the person ("Assistant: hide the images"). */
  label: string;
  /** In the order to apply: the last change's inverse first. A value of undefined removes its key. */
  undo: Change[];
  redo: Change[];
  at: number;
}

export interface HistoryOptions {
  /** Whose changes can be undone: a person's, not the engine's or a load's. */
  undoable(origin: Origin): boolean;
  /** Top-level keys left out of the history (the camera, the selection). */
  skip: ReadonlySet<string>;
  /** Changes to the same keys by the same origin this close together are one step (a slider drag, typing). */
  mergeMs: number;
  limit: number;
}

export const DEFAULT_HISTORY: HistoryOptions = {
  undoable: (origin) => origin === 'ui' || origin === 'assistant',
  skip: new Set(['camera', 'selectedLayers']),
  mergeMs: 1000,
  limit: 200,
};

/** The origin undo and redo apply their changes with: never recorded itself. */
export const HISTORY: Origin = 'history';

const pathKey = (path: readonly string[]): string => JSON.stringify(path);

/**
 * Holds one viewer document. Updates are immutable: unchanged branches keep their identity, so
 * listeners can compare old and new cheaply. Every update is validated as a whole; an invalid one
 * throws and changes nothing.
 */
export class DocumentStore {
  private current: ViewerDocument;
  private listeners = new Set<DocumentListener>();
  private readonly history: HistoryOptions;
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  private nextEntry = 1;
  /** Open groups, by origin: their changes go into one entry. */
  private groups = new Map<Origin, { label: string; entry: HistoryEntry | null }>();

  constructor(doc: ViewerDocument = emptyDocument(), history: HistoryOptions = DEFAULT_HISTORY) {
    this.current = validateDocument(doc);
    this.history = history;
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
    const prev = this.current;
    this.commit(validateDocument(next), effective, origin);
    this.record(prev, effective, origin);
    return effective;
  }

  set(path: string[], value: unknown, origin: Origin): void {
    this.apply([{ path, value }], origin);
  }

  /** A new document altogether (a load, a view opened): the history starts again. */
  replace(doc: ViewerDocument, origin: Origin): void {
    const next = validateDocument(structuredClone(doc));
    this.undoStack = [];
    this.redoStack = [];
    this.commit(next, [{ path: [], value: next }], origin);
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** The step undo would take back, if any. */
  get lastStep(): Readonly<HistoryEntry> | undefined {
    return this.undoStack.at(-1);
  }

  /**
   * Makes every undoable change `origin` makes until `end` is called one step, labelled for the
   * person: an assistant's answer, say. Returns `end`.
   */
  beginGroup(origin: Origin, label: string): () => void {
    const group = { label, entry: null };
    this.groups.set(origin, group);
    return () => {
      if (this.groups.get(origin) === group) this.groups.delete(origin);
    };
  }

  /** Takes back the last step. False when there is none, or the document can no longer go back (the step is dropped). */
  undo(): boolean {
    return this.step(this.undoStack, this.redoStack, 'undo');
  }

  redo(): boolean {
    return this.step(this.redoStack, this.undoStack, 'redo');
  }

  private step(from: HistoryEntry[], to: HistoryEntry[], way: 'undo' | 'redo'): boolean {
    const entry = from.pop();
    if (!entry) return false;
    for (const g of this.groups.values()) if (g.entry === entry) g.entry = null;
    let next: unknown = this.current;
    try {
      for (const c of entry[way]) next = setIn(next, c.path, c.value === undefined ? undefined : structuredClone(c.value), []);
      this.commit(validateDocument(next), entry[way].map((c) => ({ path: [...c.path], value: c.value })), HISTORY);
    } catch (err) {
      // Something else changed what the step touched (the engine removed a layer, say): it cannot be taken.
      if (err instanceof DocumentError) return false;
      throw err;
    }
    to.push(entry);
    return true;
  }

  private record(prev: ViewerDocument, changes: Change[], origin: Origin): void {
    if (!this.history.undoable(origin)) return;
    const kept = changes.filter((c) => c.path.length > 0 && !this.history.skip.has(c.path[0]));
    if (!kept.length) return;
    this.redoStack = [];
    const now = Date.now();
    const undo = kept.map((c) => ({ path: [...c.path], value: valueAt(prev, c.path) })).reverse();
    const redo = kept.map((c) => ({ path: [...c.path], value: structuredClone(c.value) }));
    const group = this.groups.get(origin);
    const last = this.undoStack.at(-1);
    const target = group ? group.entry : last && this.merges(last, kept, origin, now) ? last : null;
    if (target && target === this.undoStack.at(-1)) {
      // The earliest value of each key is what undo goes back to; the latest is what redo sets.
      const known = new Set(target.undo.map((c) => pathKey(c.path)));
      target.undo = [...undo.filter((c) => !known.has(pathKey(c.path))), ...target.undo];
      target.redo = [...target.redo.filter((c) => !kept.some((k) => pathKey(k.path) === pathKey(c.path))), ...redo];
      target.at = now;
      return;
    }
    const entry: HistoryEntry = { id: this.nextEntry++, origin, label: group?.label ?? '', undo, redo, at: now };
    if (group) group.entry = entry;
    this.undoStack.push(entry);
    if (this.undoStack.length > this.history.limit) this.undoStack.shift();
  }

  private merges(last: HistoryEntry, changes: Change[], origin: Origin, now: number): boolean {
    if (last.origin !== origin || last.label || now - last.at > this.history.mergeMs) return false;
    const paths = new Set(last.redo.map((c) => pathKey(c.path)));
    return changes.every((c) => paths.has(pathKey(c.path)));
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
