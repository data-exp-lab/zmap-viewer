/**
 * The script an editor panel has open: one of the document's scripts of its language, or a scratch
 * buffer of its own. Edits to an open script go into the document (after a short pause), and a
 * change to it from elsewhere (another view of the session) comes into the editor.
 */
import { computed, ref, watch } from 'vue';
import type { EditorView } from 'codemirror';
import type { ScriptLanguage } from '../model/document';
import { newScript, scriptsOf, setScriptText } from '../model/scripts';
import type { ViewerContext } from '../plugins/types';

/** The last request to open a script, from the tree; `n` tells requests for the same script apart. */
const request = ref<{ id: string; n: number } | null>(null);
let requests = 0;

/** Opens a script in its panel. */
export function openScript(ctx: ViewerContext, id: string): void {
  const s = ctx.doc.value.scripts[id];
  if (!s) return;
  request.value = { id, n: ++requests };
  ctx.workspace.open(s.language === 'sql' ? 'sql' : 'python');
}

const WRITE_DELAY_MS = 400;

export function useScriptBuffer(ctx: ViewerContext, language: ScriptLanguage, getView: () => EditorView | null) {
  /** The open script's id; null for the scratch buffer. */
  const current = ref<string | null>(null);
  const list = computed(() => scriptsOf(ctx.doc.value, language));
  let scratch = '';
  let timer: ReturnType<typeof setTimeout> | null = null;
  let handled = 0;

  const text = (): string => getView()?.state.doc.toString() ?? '';
  function replace(value: string): void {
    const view = getView();
    if (view && view.state.doc.toString() !== value) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
  }
  function flush(): void {
    if (timer) clearTimeout(timer);
    timer = null;
    if (current.value) ctx.store.apply(setScriptText(ctx.doc.value, current.value, text()), 'ui');
  }

  /** Shows a script (or the scratch buffer, with null), keeping what was being written. */
  function show(id: string | null): void {
    flush();
    if (current.value === null) scratch = text();
    if (id !== null && !(id in ctx.doc.value.scripts)) id = null;
    current.value = id;
    replace(id === null ? scratch : ctx.doc.value.scripts[id].text);
  }

  /** For the editor's update listener. */
  function edited(): void {
    if (!current.value) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, WRITE_DELAY_MS);
  }

  /** The editor's text as a new script; asks for its name. */
  async function saveAs(): Promise<void> {
    const label = await ctx.commands.prompt({
      title: language === 'sql' ? 'Name the query' : 'Name the script',
      ok: 'Save',
      validate: (v) => (v.trim() ? '' : 'A script needs a name.'),
    });
    if (label === null) return;
    const { id, changes } = newScript(ctx.doc.value, language, text(), label);
    ctx.store.apply(changes, 'ui');
    current.value = id;
  }

  /** Takes a request from the tree, if there is one for this language not yet taken. */
  function takeRequest(): void {
    const r = request.value;
    if (!r || r.n === handled || ctx.doc.value.scripts[r.id]?.language !== language) return;
    handled = r.n;
    show(r.id);
  }

  watch(request, takeRequest);
  // From elsewhere: the open script changed or went.
  watch(
    () => (current.value ? (ctx.doc.value.scripts[current.value]?.text ?? null) : undefined),
    (value) => {
      if (value === undefined) return;
      if (value === null) {
        current.value = null;
        replace(scratch);
      } else if (!timer) replace(value);
    },
  );

  return { current, list, show, edited, saveAs, takeRequest, flush };
}
