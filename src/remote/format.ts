import type { RemoteState } from './controller';
import type { RemotePlan } from './types';

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

export function formatCount(value: number): string {
  return compact.format(value);
}

function formatBytes(bytes: number): string {
  const units = ['B', 'kB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.max(Math.floor(Math.log10(bytes || 1) / 3), 0), units.length - 1);
  return `${compact.format(bytes / 1000 ** i)} ${units[i]}`;
}

export function formatEstimate({ points, bytes, requests, note }: RemotePlan['estimate']): string {
  const parts = [`~${compact.format(points)} points`];
  if (bytes !== undefined) parts.push(`~${formatBytes(bytes)}`);
  if (requests !== undefined) parts.push(`${compact.format(requests)} ${requests === 1 ? 'request' : 'requests'}`);
  if (note) parts.push(note);
  return parts.join(' · ');
}

export const NOT_CHECKED = 'Not checked for this view — click "Check points in view"';

export interface StatusOptions {
  /** As `RemoteSource.livePlanning`: false means a stale plan is not replaced by itself. */
  livePlanning?: boolean;
}

export function statusLine<S>(
  { status, plan, planCurrent, progress, pointCount, error }: RemoteState<S>,
  { livePlanning = true }: StatusOptions = {},
): string {
  const shown = pointCount === null ? null : `${pointCount.toLocaleString('en-US')} points`;
  if (!livePlanning && !planCurrent && ['idle', 'ready', 'over-budget', 'loaded'].includes(status)) {
    return shown ? `${shown} shown · ${NOT_CHECKED}` : NOT_CHECKED;
  }
  switch (status) {
    case 'idle':
      return 'Not fetched';
    case 'planning':
      return 'Estimating…';
    case 'ready':
    case 'over-budget': {
      if (!plan) return shown ?? 'Not fetched';
      const estimate = plan.estimateText ?? formatEstimate(plan.estimate);
      const next = shown ? `${shown} shown · next ${estimate}` : estimate;
      return status === 'over-budget' ? `${next} · over suggested budget` : next;
    }
    case 'loading': {
      if (!progress) return 'Loading…';
      const { loaded, total, unit, points } = progress;
      const count = total === undefined ? compact.format(loaded) : `${compact.format(loaded)} / ${compact.format(total)}`;
      const received = points === undefined ? '' : ` · ${compact.format(points)} points`;
      return `Loading… ${count}${unit ? ` ${unit}` : ''}${received}`;
    }
    case 'loaded':
      return shown ?? 'Loaded';
    case 'error':
      return shown ? `${error} (still showing ${shown})` : (error ?? 'Failed');
  }
}
