/** What is in use already: a set of names, or a test. */
export type Taken = ReadonlySet<string> | ((name: string) => boolean);

const isTaken = (taken: Taken, name: string): boolean => (typeof taken === 'function' ? taken(name) : taken.has(name));

/** The first n from `from` up whose name, `name(n)`, is not taken. */
export function freeNumber(name: (n: number) => string, taken: Taken, from = 1): number {
  let n = from;
  while (isTaken(taken, name(n))) n++;
  return n;
}

/** `base` if it is free, else `base_2`, `base_3`… */
export function freeId(base: string, taken: Taken): string {
  return isTaken(taken, base) ? `${base}_${freeNumber((n) => `${base}_${n}`, taken, 2)}` : base;
}
