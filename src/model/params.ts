/**
 * Typed parameters, as stack steps and charts have them: what each is (a column, a number, code…),
 * which the editors draw as fields, and their values with defaults filled in.
 */
import type { StepParam } from './document';

export type ParamSpec = { name: string; label: string; help?: string } & (
  | { kind: 'column'; numeric?: boolean; default?: string }
  | { kind: 'columns'; default?: string[] }
  | { kind: 'number'; default: number; min?: number; max?: number; step?: number }
  | { kind: 'text'; default: string; placeholder?: string }
  | { kind: 'choice'; default: string; options: readonly { value: string; label: string }[] }
  | { kind: 'boolean'; default: boolean }
  | { kind: 'code'; language: 'sql' | 'python'; default: string }
);

/** Parameters with every one their spec has: the value given, or else the default. */
export function paramsOf(spec: { params: readonly ParamSpec[] }, given: { params: Readonly<Record<string, StepParam>> }): Record<string, StepParam> {
  const out: Record<string, StepParam> = {};
  for (const p of spec.params) {
    const v = given.params[p.name];
    const fits =
      v !== undefined &&
      (p.kind === 'number' ? typeof v === 'number' : p.kind === 'boolean' ? typeof v === 'boolean' : p.kind === 'columns' ? Array.isArray(v) : typeof v === 'string');
    out[p.name] = fits ? v : (p.default ?? (p.kind === 'columns' ? [] : ''));
  }
  return out;
}
