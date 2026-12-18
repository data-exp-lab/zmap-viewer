/**
 * Runs `work` one at a time: a call while it runs asks for one more run once it ends, and every
 * caller gets the promise of the runs that settle it.
 */
export class Coalesced {
  private busy: Promise<void> | null = null;
  private again = false;
  private stopped = false;
  private readonly work: () => Promise<void>;

  constructor(work: () => Promise<void>) {
    this.work = work;
  }

  run(): Promise<void> {
    if (this.busy) {
      this.again = true;
      return this.busy;
    }
    this.busy = (async () => {
      try {
        do {
          this.again = false;
          await this.work();
        } while (this.again && !this.stopped);
      } finally {
        this.busy = null;
      }
    })();
    return this.busy;
  }

  /** From inside `work`: one more run after this one. */
  runAgain(): void {
    this.again = true;
  }

  /** No more runs after the one going on. */
  stop(): void {
    this.stopped = true;
  }

  /** Whether `stop` was called: work under way should drop its results. */
  get isStopped(): boolean {
    return this.stopped;
  }
}

/** A number for each object, the same while it lives: data identity in a cache key. */
export class ObjectTokens {
  private readonly ids = new WeakMap<object, number>();
  private next = 1;

  of(o: object): number {
    let n = this.ids.get(o);
    if (n === undefined) this.ids.set(o, (n = this.next++));
    return n;
  }
}

/** What reruns a runner: the scene's status and the document. */
export interface RerunSources<D> {
  status(): { phase: string };
  onStatus(listener: (s: { phase: string; layers: unknown; tables: unknown }) => void): () => void;
  doc(): D;
  subscribe(listener: (doc: D) => void): () => void;
}

/**
 * Calls `check` once the scene is ready, and again, `delay` ms after the last change, whenever the
 * scene's layers or tables change or `changed` says the document did. Returns `soon`, to ask for a
 * check, and `stop`.
 */
export function rerunOnChange<D>(sources: RerunSources<D>, check: () => void, changed: (now: D, before: D) => boolean, delay: number): { soon(): void; stop(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (sources.status().phase === 'ready') check();
    }, delay);
  };
  let seen: unknown[] = [];
  const offStatus = sources.onStatus((s) => {
    const now = [s.phase, s.layers, s.tables];
    if (now.some((v, k) => v !== seen[k])) soon();
    seen = now;
  });
  let before = sources.doc();
  const offDoc = sources.subscribe((d) => {
    if (changed(d, before)) soon();
    before = d;
  });
  return {
    soon,
    stop() {
      clearTimeout(timer);
      offStatus();
      offDoc();
    },
  };
}
