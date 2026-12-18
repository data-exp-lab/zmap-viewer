import type { LoadedSummary, RemoteState } from './controller.ts';
import type { RemoteEstimate, RemotePlan } from './types.ts';

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

export function formatCount(value: number): string {
  return compact.format(value);
}

export function formatBytes(bytes: number): string {
  const units = ['B', 'kB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.max(Math.floor(Math.log10(bytes || 1) / 3), 0), units.length - 1);
  return `${compact.format(bytes / 1000 ** i)} ${units[i]}`;
}

/** "~5 MB download", or "≤5 MB download" for an upper bound; empty when the size is unknown. */
export function formatDownload({ bytes, bytesUpperBound }: RemoteEstimate): string {
  if (bytes === undefined) return '';
  return `${bytesUpperBound ? '≤' : '~'}${formatBytes(bytes)} download`;
}

export function formatMemory(bytes: number): string {
  return `~${formatBytes(bytes)} in memory`;
}

export function formatEstimate(estimate: RemoteEstimate): string {
  const { points, memoryBytes, requests, note } = estimate;
  const parts = [`~${compact.format(points)} points`, formatDownload(estimate)];
  if (memoryBytes !== undefined) parts.push(formatMemory(memoryBytes));
  if (requests !== undefined) parts.push(`${compact.format(requests)} ${requests === 1 ? 'request' : 'requests'}`);
  if (note) parts.push(note);
  return parts.filter(Boolean).join(' · ');
}

export const NOT_CHECKED = 'Not checked for this view — click "Check points in view"';

export interface StatusOptions {
  /** As `RemoteSource.livePlanning`: false means a stale plan is not replaced by itself. */
  livePlanning?: boolean;
}

/** `current` describes the data shown; `next` what pressing Fetch would do, or what is happening now. */
export interface StatusLines {
  current?: string;
  next: string;
}

function showingLine({ points, memoryBytes, description }: LoadedSummary): string {
  const parts = [`${points.toLocaleString('en-US')} points`, formatMemory(memoryBytes)];
  if (description) parts.push(description);
  return `Showing: ${parts.join(' · ')}`;
}

function planLine(plan: RemotePlan): string {
  const { estimate } = plan;
  if (estimate.points === 0) return `On Fetch: nothing to load${estimate.note ? ` (${estimate.note})` : ''}`;
  let line = `On Fetch, will load: ${plan.estimateText ?? formatEstimate(estimate)}`;
  if (plan.overBudget) {
    line +=
      plan.budget && plan.budget > 0
        ? ` · ${Number((estimate.points / plan.budget).toPrecision(2))}× suggested budget (${compact.format(plan.budget)} points)`
        : ' · over suggested budget';
  }
  return line;
}

function nextLine<S>(
  { status, plan, planCurrent, progress, error }: RemoteState<S>,
  livePlanning: boolean,
): string {
  switch (status) {
    case 'planning':
      return 'On Fetch, will load: estimating…';
    case 'loading': {
      if (!progress) return 'Loading…';
      const { loaded, total, unit, points } = progress;
      const count = total === undefined ? compact.format(loaded) : `${compact.format(loaded)} / ${compact.format(total)}`;
      const received = points === undefined ? '' : ` · ${compact.format(points)} points`;
      return `Loading: ${count}${unit ? ` ${unit}` : ''}${received}`;
    }
    case 'error':
      return error ?? 'Failed';
    default:
      if (!livePlanning && !planCurrent) return NOT_CHECKED;
      return plan ? planLine(plan) : 'Not estimated yet';
  }
}

export function statusLines<S>(state: RemoteState<S>, { livePlanning = true }: StatusOptions = {}): StatusLines {
  const next = nextLine(state, livePlanning);
  return state.loaded ? { current: showingLine(state.loaded), next } : { next };
}
