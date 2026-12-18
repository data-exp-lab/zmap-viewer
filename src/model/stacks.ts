/** Changes to items' modifier stacks, as document changes. */
import type { Change, StackStep, StepParam, ViewerDocument } from './document';
import { MAX_STACK_STEPS } from './document';

const stackOf = (doc: ViewerDocument, item: string): StackStep[] => doc.stacks[item] ?? [];

function withStack(doc: ViewerDocument, item: string, steps: StackStep[]): Change[] {
  if (steps.length > 0) return [{ path: ['stacks'], value: { ...doc.stacks, [item]: steps } }];
  const { [item]: _, ...rest } = doc.stacks;
  return [{ path: ['stacks'], value: rest }];
}

/** A step id not in the stack yet: the type's id, then `_2`, `_3`… */
export function stepId(steps: readonly StackStep[], type: string): string {
  const taken = new Set(steps.map((s) => s.id));
  const base = type.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 56) || 'step';
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}

/** Adds a step at the end of an item's stack (the top of what is applied last), with these parameters. */
export function addStep(doc: ViewerDocument, item: string, type: string, params: Record<string, StepParam> = {}): { changes: Change[]; id: string } {
  const steps = stackOf(doc, item);
  if (steps.length >= MAX_STACK_STEPS) throw new Error(`A stack holds at most ${MAX_STACK_STEPS} steps.`);
  const id = stepId(steps, type);
  return { changes: withStack(doc, item, [...steps, { id, type, enabled: true, params }]), id };
}

export function setStepParam(doc: ViewerDocument, item: string, step: string, name: string, value: StepParam): Change[] {
  return withStack(
    doc,
    item,
    stackOf(doc, item).map((s) => (s.id === step ? { ...s, params: { ...s.params, [name]: value } } : s)),
  );
}

export function setStepEnabled(doc: ViewerDocument, item: string, step: string, enabled: boolean): Change[] {
  return withStack(
    doc,
    item,
    stackOf(doc, item).map((s) => (s.id === step ? { ...s, enabled } : s)),
  );
}

/** Moves a step up (-1) or down (+1) the stack; at either end it stays. */
export function moveStep(doc: ViewerDocument, item: string, step: string, by: -1 | 1): Change[] {
  const steps = [...stackOf(doc, item)];
  const k = steps.findIndex((s) => s.id === step);
  const to = k + by;
  if (k < 0 || to < 0 || to >= steps.length) return [];
  [steps[k], steps[to]] = [steps[to], steps[k]];
  return withStack(doc, item, steps);
}

export function removeStep(doc: ViewerDocument, item: string, step: string): Change[] {
  return withStack(
    doc,
    item,
    stackOf(doc, item).filter((s) => s.id !== step),
  );
}

/** A copy of a step, right after it. */
export function duplicateStep(doc: ViewerDocument, item: string, step: string): Change[] {
  const steps = stackOf(doc, item);
  const k = steps.findIndex((s) => s.id === step);
  if (k < 0) return [];
  if (steps.length >= MAX_STACK_STEPS) throw new Error(`A stack holds at most ${MAX_STACK_STEPS} steps.`);
  const copy = { ...steps[k], id: stepId(steps, steps[k].type), params: structuredClone(steps[k].params) };
  return withStack(doc, item, [...steps.slice(0, k + 1), copy, ...steps.slice(k + 1)]);
}

/** Copies one item's stack onto others, replacing theirs: for reusing a stack between items. */
export function copyStack(doc: ViewerDocument, from: string, to: readonly string[]): Change[] {
  const steps = stackOf(doc, from);
  const stacks = { ...doc.stacks };
  for (const item of to) {
    if (item === from) continue;
    if (steps.length) stacks[item] = structuredClone(steps);
    else delete stacks[item];
  }
  return [{ path: ['stacks'], value: stacks }];
}
