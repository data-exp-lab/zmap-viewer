import { describe, expect, it } from 'vitest';
import { chartsPlugin, holeLogsPlugin } from '../plugins/builtin';
import type { ViewerContext } from '../plugins/types';
import { pinnedId } from './types';

const withLayers = (kinds: string[]) => ({ status: { value: { layers: kinds.map((kind, k) => ({ id: `l${k}`, kind })) } } }) as unknown as ViewerContext;

describe('the strip logs', () => {
  it('are a chart pinned in the Charts panel while there are holes, not a panel of their own', () => {
    expect(holeLogsPlugin.panels ?? []).toEqual([]);
    const [logs] = holeLogsPlugin.chartTypes!;
    expect(logs.id).toBe('logs');
    expect(logs.component).toBeDefined();
    expect(logs.pinned!.when(withLayers(['surface', 'hole']))).toBe(true);
    expect(logs.pinned!.when(withLayers(['surface']))).toBe(false);
    expect(pinnedId('logs')).toBe('@logs');
    // The logs are drawn there, so the Charts panel cannot be turned off.
    expect(chartsPlugin.builtin).toBe(true);
  });

  it('open with Alt+3', () => {
    expect(holeLogsPlugin.commands!.find((c) => c.id === 'show-logs')!.keys).toEqual(['Alt+Digit3']);
  });
});
