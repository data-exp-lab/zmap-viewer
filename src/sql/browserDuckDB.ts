/**
 * DuckDB-WASM in the browser, served from the viewer's own origin (the bundle below is a build
 * asset, not a CDN). Loaded the first time the SQL panel needs it. Only the build that uses
 * WebAssembly exceptions is shipped: every browser the viewer runs in has them, and the build
 * without them would add another 41 MB to the site.
 */
import * as duckdb from '@duckdb/duckdb-wasm';
import ehWasm from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url';
import ehWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url';
import { SqlDatabase } from './database';

export async function openBrowserDatabase(): Promise<SqlDatabase> {
  const worker = new Worker(ehWorker);
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
  await db.instantiate(ehWasm);
  const conn = await db.connect();
  const database = await SqlDatabase.open({
    query: (sql) => conn.query(sql),
    insertArrowFromIPCStream: (buffer, options) => conn.insertArrowFromIPCStream(buffer, options),
    close: async () => {
      await conn.close();
      await db.terminate();
      worker.terminate();
    },
  });
  return database;
}
