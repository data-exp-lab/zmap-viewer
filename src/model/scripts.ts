/** Named scripts in the document (`doc.scripts`). Each function returns the changes to apply. */
import type { Change, Script, ScriptLanguage, ViewerDocument } from './document';
import { freeNumber } from './ids';

const PREFIX: Record<ScriptLanguage, string> = { sql: 'query', python: 'script' };

/** A new script, with an id and name not yet used: `query_1` / "Query 1", `script_2` / "Script 2". */
export function newScript(doc: ViewerDocument, language: ScriptLanguage, text: string, label?: string): { id: string; changes: Change[] } {
  const from = Object.values(doc.scripts).filter((s) => s.language === language).length + 1;
  const n = freeNumber((k) => `${PREFIX[language]}_${k}`, (id) => id in doc.scripts, from);
  const id = `${PREFIX[language]}_${n}`;
  const name = label?.trim().slice(0, 200) || `${PREFIX[language][0].toUpperCase()}${PREFIX[language].slice(1)} ${n}`;
  const script: Script = { label: name, language, text };
  return { id, changes: [{ path: ['scripts', id], value: script }] };
}

export function setScriptText(doc: ViewerDocument, id: string, text: string): Change[] {
  const s = doc.scripts[id];
  return s && s.text !== text ? [{ path: ['scripts', id, 'text'], value: text }] : [];
}

export function renameScript(doc: ViewerDocument, id: string, label: string): Change[] {
  const name = label.trim().slice(0, 200);
  return doc.scripts[id] && name ? [{ path: ['scripts', id, 'label'], value: name }] : [];
}

export function deleteScript(doc: ViewerDocument, id: string): Change[] {
  if (!(id in doc.scripts)) return [];
  const { [id]: _, ...rest } = doc.scripts;
  return [{ path: ['scripts'], value: rest }];
}

/** The scripts of one language, by name. */
export function scriptsOf(doc: ViewerDocument, language: ScriptLanguage): { id: string; script: Script }[] {
  return Object.entries(doc.scripts)
    .filter(([, s]) => s.language === language)
    .map(([id, script]) => ({ id, script }))
    .sort((a, b) => a.script.label.localeCompare(b.script.label));
}
