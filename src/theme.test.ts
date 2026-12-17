import { describe, expect, it } from 'vitest';
import { hostPrefersLight, isThemeChoice, resolveTheme } from './theme';

const body = (dataset: Record<string, string> = {}, classes: string[] = []) => ({
  dataset,
  classList: { contains: (c: string) => classes.includes(c) },
});

describe('theme', () => {
  it('reads JupyterLab and VS Code themes, and nothing elsewhere', () => {
    expect(hostPrefersLight(body({ jpThemeLight: 'true' }))).toBe(true);
    expect(hostPrefersLight(body({ jpThemeLight: 'false' }))).toBe(false);
    expect(hostPrefersLight(body({}, ['vscode-light']))).toBe(true);
    expect(hostPrefersLight(body({}, ['vscode-dark']))).toBe(false);
    expect(hostPrefersLight(body())).toBeNull();
  });

  it('auto follows the host first, then the system; a choice wins', () => {
    expect(resolveTheme('auto', true, true)).toBe('light');
    expect(resolveTheme('auto', false, false)).toBe('dark');
    expect(resolveTheme('auto', null, false)).toBe('light');
    expect(resolveTheme('auto', null, true)).toBe('dark');
    expect(resolveTheme('dark', true, false)).toBe('dark');
    expect(resolveTheme('light', false, true)).toBe('light');
  });

  it('accepts only known choices', () => {
    expect(['auto', 'light', 'dark', 'blue', 1, null].map(isThemeChoice)).toEqual([true, true, true, false, false, false]);
  });
});
