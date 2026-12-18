/**
 * Text sent to the SQL or Python editor from elsewhere (the layer tree's menu): the panel opens on
 * its scratch buffer with it, and a query is run once DuckDB is ready.
 */
import { ref } from 'vue';
import type { ViewerContext } from '../plugins/types';

export interface EditorRequest {
  panel: 'sql' | 'python';
  text: string;
  /** Replace the scratch buffer, or add a line at its end. */
  mode: 'replace' | 'append';
  n: number;
}

export const editorRequest = ref<EditorRequest | null>(null);
let requests = 0;

export function requestEditor(ctx: ViewerContext, panel: EditorRequest['panel'], text: string, mode: EditorRequest['mode']): void {
  editorRequest.value = { panel, text, mode, n: ++requests };
  ctx.workspace.open(panel);
}

/** Takes a request for `panel`, if there is one: once taken, it is gone. */
export function takeEditorRequest(panel: EditorRequest['panel']): EditorRequest | null {
  const r = editorRequest.value;
  if (!r || r.panel !== panel) return null;
  editorRequest.value = null;
  return r;
}

/** The editor text after a request: its text, or the old text with the request's added on a line of its own. */
export function requestedText(old: string, r: EditorRequest): string {
  if (r.mode === 'replace') return r.text;
  const base = old.replace(/\s*$/, '');
  return base ? `${base}\n${r.text}\n` : `${r.text}\n`;
}
