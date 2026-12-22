/** Edits of a mesh layer's filter, one condition per column. */
import type { MeshCondition } from '@data-exp-lab/layers';

/** Whether the condition restricts nothing, or (with no values) is not yet a choice. */
const isBlank = (c: MeshCondition): boolean => ('values' in c ? c.values.length === 0 : c.range[0] === null && c.range[1] === null);

/** The filter with the condition on `property` replaced by `condition`, or taken out if it is null or blank. */
export function setCondition(filter: readonly MeshCondition[] | null, property: string, condition: MeshCondition | null): MeshCondition[] | null {
  const out = [...(filter ?? [])];
  const at = out.findIndex((c) => c.property === property);
  const next = condition && !isBlank(condition) ? [condition] : [];
  if (at >= 0) out.splice(at, 1, ...next);
  else out.push(...next);
  return out.length ? out : null;
}
