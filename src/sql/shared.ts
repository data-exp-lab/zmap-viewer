/** The one DuckDB of the page, opened the first time something needs it: the SQL panel or a modifier. */
import type { SqlDatabase } from './database';

let opening: Promise<SqlDatabase> | null = null;

export function sharedDatabase(): Promise<SqlDatabase> {
  if (!opening) {
    // Its own chunk: DuckDB is large, and only loads when used.
    opening = import('./browserDuckDB').then((m) => m.openBrowserDatabase());
    opening.catch(() => {
      opening = null;
    });
  }
  return opening;
}
