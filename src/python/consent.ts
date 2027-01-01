/**
 * Asking before Python that someone else wrote runs. Python runs in the page with the viewer's own
 * access: it can read every loaded layer and send it anywhere. Code the person writes runs as it
 * always has; code that arrives with an opened view, a view link, a scene file or from the
 * assistant waits until they agree to run it.
 *
 * Framework-free: the scene feeds it the document's changes, and the Python runners ask `clear`
 * before they run anything.
 */
import type { Origin } from '../model/store';

/** Changes from these run without asking: the person's own edits, undo and redo, and their notebook. */
const TRUSTED: ReadonlySet<Origin> = new Set(['ui', 'history', 'kernel']);

export type CodeSource = 'assistant' | 'view';

export interface WaitingCode {
  code: string;
  source: CodeSource;
}

export const DECLINED = 'Not run: you chose not to run Python that came with this view. Edit the script to run it.';

/** Every string in a value, however deep. */
function strings(value: unknown, into: Set<string>): Set<string> {
  if (typeof value === 'string') into.add(value);
  else if (Array.isArray(value)) for (const v of value) strings(v, into);
  else if (value && typeof value === 'object') for (const v of Object.values(value)) strings(v, into);
  return into;
}

interface Waiter extends WaitingCode {
  resolve(): void;
  reject(err: Error): void;
}

export class CodeConsent {
  /** Code that arrived from elsewhere and has not been agreed to, with where it came from. */
  private held = new Map<string, CodeSource>();
  private declined = new Set<string>();
  private waiters: Waiter[] = [];
  private listeners = new Set<(waiting: readonly WaitingCode[]) => void>();

  /**
   * Notes a document change. Strings that an untrusted change brings in are held: the runners
   * pass code exactly as the document holds it, so no need to know which fields are code.
   */
  note(doc: unknown, prev: unknown, origin: Origin): void {
    if (TRUSTED.has(origin)) return;
    const before = strings(prev, new Set());
    const source: CodeSource = origin === 'assistant' ? 'assistant' : 'view';
    for (const s of strings(doc, new Set())) {
      if (!before.has(s) && s.trim() && !this.held.has(s)) this.held.set(s, source);
    }
  }

  /** Resolves when `code` may run: at once, unless it is held, then when the person agrees. */
  clear(code: string): Promise<void> {
    const source = this.held.get(code);
    if (source === undefined) return Promise.resolve();
    if (this.declined.has(code)) return Promise.reject(new Error(DECLINED));
    return new Promise<void>((resolve, reject) => {
      this.waiters.push({ code, source, resolve, reject });
      this.changed();
    });
  }

  /** The code waiting for an answer, each once. */
  waiting(): WaitingCode[] {
    const seen = new Map<string, WaitingCode>();
    for (const w of this.waiters) if (!seen.has(w.code)) seen.set(w.code, { code: w.code, source: w.source });
    return [...seen.values()];
  }

  /** Runs everything waiting, and lets that code run from now on. */
  allow(): void {
    const waiters = this.take();
    for (const w of waiters) this.held.delete(w.code);
    for (const w of waiters) w.resolve();
  }

  /** Runs nothing that is waiting; that code stays refused until the page reloads. */
  decline(): void {
    const waiters = this.take();
    for (const w of waiters) this.declined.add(w.code);
    for (const w of waiters) w.reject(new Error(DECLINED));
  }

  subscribe(listener: (waiting: readonly WaitingCode[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private take(): Waiter[] {
    const waiters = this.waiters;
    this.waiters = [];
    this.changed();
    return waiters;
  }

  private changed(): void {
    const waiting = this.waiting();
    for (const l of this.listeners) l(waiting);
  }
}

/** The page's one gate: every Python runner and every scene share it. */
export const codeConsent = new CodeConsent();
