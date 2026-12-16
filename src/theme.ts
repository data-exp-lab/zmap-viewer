/**
 * Light or dark presentation for wherever the viewer is shown. It is a display preference, like the
 * window size, so it is not part of the viewer document and is not shared with followers.
 */
export type Theme = 'dark' | 'light';
export type ThemeChoice = 'auto' | Theme;

export const THEME_CHOICES: readonly ThemeChoice[] = ['auto', 'light', 'dark'];

/** Scene backgrounds, as RGB in 0..1. */
export const BACKGROUNDS: Record<Theme, [number, number, number]> = {
  dark: [0.12, 0.12, 0.14],
  light: [0.97, 0.97, 0.98],
};

export function isThemeChoice(x: unknown): x is ThemeChoice {
  return typeof x === 'string' && (THEME_CHOICES as readonly string[]).includes(x);
}

interface HostElement {
  dataset: Record<string, string | undefined>;
  classList: { contains(name: string): boolean };
}

/**
 * Whether the page hosting the viewer uses a light theme of its own: JupyterLab marks its body with
 * `data-jp-theme-light`, VS Code notebooks with a `vscode-light` or `vscode-dark` class. Null when
 * the host says nothing, as the viewer's own page does.
 */
export function hostPrefersLight(body: HostElement): boolean | null {
  const jp = body.dataset.jpThemeLight;
  if (jp === 'true' || jp === 'false') return jp === 'true';
  if (body.classList.contains('vscode-light') || body.classList.contains('vscode-high-contrast-light')) return true;
  if (body.classList.contains('vscode-dark') || body.classList.contains('vscode-high-contrast')) return false;
  return null;
}

/** "auto" follows the host page, then the system's preference. */
export function resolveTheme(choice: ThemeChoice, hostLight: boolean | null, systemDark: boolean): Theme {
  if (choice !== 'auto') return choice;
  if (hostLight !== null) return hostLight ? 'light' : 'dark';
  return systemDark ? 'dark' : 'light';
}
