/** The panel's runs as a script: Jupyter's percent format, so VS Code, JupyterLab (jupytext) or Spyder open it as cells. */

export interface Run {
  code: string;
  /** False when it raised. */
  ok: boolean;
  at: Date;
}

export function sessionScript(runs: readonly Run[], dataset: string): string {
  const header = [
    '# Operations run in the zmap-viewer Python panel.',
    `# Dataset: ${dataset}`,
    '# Runs in order in that panel ("Open script…"). The `viewer` module exists only there;',
    '# in a notebook, ZmapViewer.request_layer and put_grid do the same.',
    '',
  ];
  const cells = runs.map((r) => {
    const mark = r.ok ? '' : '  (raised an error)';
    return `# %% ${r.at.toISOString()}${mark}\n${r.code.trimEnd()}\n`;
  });
  return [...header, ...cells].join('\n');
}
