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

export { tableName } from '../data/layerTables';

/** The temporary table a stack step's input is put in as. */
const STEP_INPUT = '__step_input';

export class SqlDatabase {
  /** Tables put in, by name, with the table each came from: put in again only when that changes. */
  private readonly tables = new Map<string, ColumnTable>();

  private readonly conn: DuckConnection;
  /** One thing at a time: a modifier's temporary views must not be seen by another query. */
  private chain: Promise<unknown> = Promise.resolve();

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

  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  /** Makes the database hold exactly `tables`, by name; unchanged tables are not put in again. */
  sync(tables: ReadonlyMap<string, ColumnTable>): Promise<void> {
    return this.locked(async () => {
      for (const name of [...this.tables.keys()]) {
        if (!tables.has(name)) {
          await this.conn.query(`DROP TABLE IF EXISTS ${quoteIdent(name)}`);
          this.tables.delete(name);
        }
      }
      await this.put(tables);
    });
  }

  /**
   * Runs `sql` with each name of `inputs` standing for its table (a temporary view for the run),
   * after putting in `tables` (those not in already). Names that are tables' own names need no view.
   */
  run(tables: ReadonlyMap<string, ColumnTable>, inputs: Readonly<Record<string, string>>, sql: string): Promise<Table> {
    return this.locked(async () => {
      await this.put(tables);
      const views = Object.entries(inputs).filter(([name, table]) => name !== table);
      try {
        for (const [name, table] of views) await this.conn.query(`CREATE OR REPLACE TEMP VIEW ${quoteIdent(name)} AS SELECT * FROM main.${quoteIdent(table)}`);
        return await this.checked(sql);
      } finally {
        for (const [name] of views) await this.conn.query(`DROP VIEW IF EXISTS temp.${quoteIdent(name)}`);
      }
    });
  }

  /** Runs `sql` with `input` standing for `table`, which is put in for the run only (a modifier stack's step). */
  over(table: ColumnTable, sql: string): Promise<Table> {
    return this.locked(async () => {
      const { tableToIPC } = await import('apache-arrow');
      await this.conn.query(`DROP TABLE IF EXISTS main.${quoteIdent(STEP_INPUT)}`);
      await this.conn.insertArrowFromIPCStream(tableToIPC(await toArrow(table), 'stream'), { name: STEP_INPUT, create: true });
      try {
        await this.conn.query(`CREATE OR REPLACE TEMP VIEW input AS SELECT * FROM main.${quoteIdent(STEP_INPUT)}`);
        return await this.checked(sql);
      } finally {
        await this.conn.query(`DROP VIEW IF EXISTS temp.input`);
        await this.conn.query(`DROP TABLE IF EXISTS main.${quoteIdent(STEP_INPUT)}`);
      }
    });
  }

  private async put(tables: ReadonlyMap<string, ColumnTable>): Promise<void> {
    for (const [name, table] of tables) {
      if (this.tables.get(name) === table) continue;
      const { tableToIPC } = await import('apache-arrow');
      await this.conn.query(`DROP TABLE IF EXISTS ${quoteIdent(name)}`);
      await this.conn.insertArrowFromIPCStream(tableToIPC(await toArrow(table), 'stream'), { name, create: true });
      this.tables.set(name, table);
    }
  }

  query(sql: string): Promise<Table> {
    return this.locked(() => this.checked(sql));
  }

  private async checked(sql: string): Promise<Table> {
    const result = await this.conn.query(sql);
    if (result.numRows > MAX_RESULT_ROWS) throw new Error(`the result has ${result.numRows} rows, over ${MAX_RESULT_ROWS}: aggregate, filter or LIMIT it`);
    return result;
  }

  async close(): Promise<void> {
    await this.conn.close();
  }
}
