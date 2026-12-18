/**
 * DuckDB over the viewer's tables. The database lives in a worker and reads nothing but what it
 * is given: external access is off before any table goes in, so a query can read neither URLs nor
 * files, and extensions are neither installed nor loaded (a request to DuckDB's extension
 * repository would tell a third party what is being done, and from where). DuckDB refuses to turn
 * external access back on while it runs.
 */
import type { Table } from 'apache-arrow';
import { toArrow, type ColumnTable } from '@data-exp-lab/tables';

/** What the viewer needs of a DuckDB connection; the browser's (async) and Node's (blocking) both fit. */
export interface DuckConnection {
  query(sql: string): Promise<Table> | Table;
  insertArrowFromIPCStream(buffer: Uint8Array, options: { name: string; create?: boolean }): Promise<void> | void;
  close(): Promise<void> | void;
}

/** Settings applied to a new connection before anything else. */
export const LOCKDOWN = ['SET autoinstall_known_extensions = false', 'SET autoload_known_extensions = false', 'SET enable_external_access = false'];

/** Most rows a result may have: more is a query that should aggregate or filter. */
export const MAX_RESULT_ROWS = 1_000_000;

/** A name as a SQL identifier, quoted. */
export const quoteIdent = (name: string): string => `"${name.replaceAll('"', '""')}"`;

/** A table name for a layer id: lower case, [a-z0-9_], not starting with a digit. */
export function tableName(id: string): string {
  const s = id.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  return /^[a-z_]/.test(s) ? s : `t_${s}`;
}

export class SqlDatabase {
  /** Tables put in, by name, with the table each came from: put in again only when that changes. */
  private readonly tables = new Map<string, ColumnTable>();

  private readonly conn: DuckConnection;

  private constructor(conn: DuckConnection) {
    this.conn = conn;
  }

  static async open(conn: DuckConnection): Promise<SqlDatabase> {
    for (const sql of LOCKDOWN) await conn.query(sql);
    return new SqlDatabase(conn);
  }

  /** The tables in the database now. */
  get names(): string[] {
    return [...this.tables.keys()];
  }

  /** Makes the database hold exactly `tables`, by name; unchanged tables are not put in again. */
  async sync(tables: ReadonlyMap<string, ColumnTable>): Promise<void> {
    for (const name of [...this.tables.keys()]) {
      if (!tables.has(name)) {
        await this.conn.query(`DROP TABLE IF EXISTS ${quoteIdent(name)}`);
        this.tables.delete(name);
      }
    }
    for (const [name, table] of tables) {
      if (this.tables.get(name) === table) continue;
      const { tableToIPC } = await import('apache-arrow');
      await this.conn.query(`DROP TABLE IF EXISTS ${quoteIdent(name)}`);
      await this.conn.insertArrowFromIPCStream(tableToIPC(await toArrow(table), 'stream'), { name, create: true });
      this.tables.set(name, table);
    }
  }

  async query(sql: string): Promise<Table> {
    const result = await this.conn.query(sql);
    if (result.numRows > MAX_RESULT_ROWS) throw new Error(`the result has ${result.numRows} rows, over ${MAX_RESULT_ROWS}: aggregate, filter or LIMIT it`);
    return result;
  }

  async close(): Promise<void> {
    await this.conn.close();
  }
}
