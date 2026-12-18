/** For tests: an SqlDatabase on DuckDB-WASM in Node. */
import { createRequire } from 'node:module';
import { ConsoleLogger, createDuckDB, LogLevel, NODE_RUNTIME } from '@duckdb/duckdb-wasm/blocking';
import { SqlDatabase } from './database';

export async function openTestDatabase(): Promise<SqlDatabase> {
  const require = createRequire(import.meta.url);
  const dist = require.resolve('@duckdb/duckdb-wasm/dist/duckdb-eh.wasm').replace(/duckdb-eh\.wasm$/, '');
  const duck = await createDuckDB(
    {
      mvp: { mainModule: `${dist}duckdb-mvp.wasm`, mainWorker: `${dist}duckdb-node-mvp.worker.cjs` },
      eh: { mainModule: `${dist}duckdb-eh.wasm`, mainWorker: `${dist}duckdb-node-eh.worker.cjs` },
    },
    new ConsoleLogger(LogLevel.ERROR),
    NODE_RUNTIME,
  );
  await duck.instantiate();
  return SqlDatabase.open(duck.connect());
}
