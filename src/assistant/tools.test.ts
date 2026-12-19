import { describe, expect, it } from 'vitest';
import { DocumentError, emptyDocument, type Change } from '../model/document';
import { DocumentStore } from '../model/store';
import { assistantTools, capped, isReadOnlySql, MAX_RESULT_CHARS, type AssistantHost } from './tools';

function host(over: Partial<AssistantHost> = {}): AssistantHost & { store: DocumentStore; ran: string[] } {
  const store = new DocumentStore(emptyDocument());
  const ran: string[] = [];
  return {
    store,
    ran,
    doc: () => store.doc,
    status: () => null,
    apply: (changes: Change[]) => {
      try {
        store.apply(changes, 'assistant');
        return null;
      } catch (err) {
        if (err instanceof DocumentError) return err.message;
        throw err;
      }
    },
    commands: () => [{ id: 'reset-camera', title: 'Reset camera', description: '' }],
    runCommand: (id) => (id === 'reset-camera' ? (ran.push(id), true) : false),
    tables: () => [],
    ...over,
  };
}

const byName = (h: AssistantHost) => Object.fromEntries(assistantTools(h).map((t) => [t.name, t]));

describe('assistant tools', () => {
  it('reads the document at a path, and says when nothing is there', async () => {
    const t = byName(host());
    expect(await t.get_document.run({ path: ['scene', 'verticalExaggeration'] })).toBe(emptyDocument().scene.verticalExaggeration);
    expect(await t.get_document.run({ path: ['nope'] })).toEqual({ error: 'Nothing at ["nope"].' });
  });

  it('changes the document through the store, and passes on its refusal', async () => {
    const h = host();
    const t = byName(h);
    expect(await t.set_document.run({ changes: [{ path: ['scene', 'verticalExaggeration'], value: 40 }] })).toEqual({ ok: true });
    expect(h.store.doc.scene.verticalExaggeration).toBe(40);
    const refused = (await t.set_document.run({ changes: [{ path: ['scene', 'verticalExaggeration'], value: 'tall' }] })) as { error?: string };
    expect(refused.error).toBeTruthy();
    expect(h.store.doc.scene.verticalExaggeration).toBe(40);
    expect(await t.set_document.run({ changes: [{ path: [], value: {} }] })).toEqual({ error: 'Every change needs a path of at least one key.' });
  });

  it('runs commands by id', async () => {
    const h = host();
    const t = byName(h);
    expect(await t.run_command.run({ id: 'reset-camera' })).toEqual({ ok: true });
    expect(h.ran).toEqual(['reset-camera']);
    expect(await t.run_command.run({ id: 'launch' })).toHaveProperty('error');
  });

  it('offers SQL and the schema only when the host has them, and SQL only to read', async () => {
    expect(byName(host()).run_sql).toBeUndefined();
    const queries: string[] = [];
    const t = byName(host({ sql: async (q, limit) => (queries.push(`${q} @${limit}`), { columns: ['n'], rows: [[1]], total: 1 }), schema: () => '{"title":"doc"}' }));
    expect(await t.run_sql.run({ query: 'SELECT 1 AS n' })).toEqual({ columns: ['n'], rows: [[1]], total: 1 });
    expect(queries).toEqual(['SELECT 1 AS n @50']);
    expect(await t.run_sql.run({ query: 'DROP TABLE x' })).toHaveProperty('error');
    expect(await t.get_document_schema.run({})).toEqual({ title: 'doc' });
  });

  it('knows read-only SQL', () => {
    expect(isReadOnlySql('select * from t;')).toBe(true);
    expect(isReadOnlySql('  WITH a AS (SELECT 1) SELECT * FROM a')).toBe(true);
    expect(isReadOnlySql('SUMMARIZE samples')).toBe(true);
    expect(isReadOnlySql('SELECT 1; DROP TABLE t')).toBe(false);
    expect(isReadOnlySql('CREATE TABLE t AS SELECT 1')).toBe(false);
    expect(isReadOnlySql('')).toBe(false);
  });

  it('cuts long results short and says so', () => {
    expect(capped({ a: 1 })).toEqual({ a: 1 });
    const long = capped('x'.repeat(MAX_RESULT_CHARS * 2)) as { truncated: boolean; json: string };
    expect(long.truncated).toBe(true);
    expect(long.json).toHaveLength(MAX_RESULT_CHARS);
  });
});
