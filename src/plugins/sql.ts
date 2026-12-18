/**
 * SQL (DuckDB-WASM) over the layers' tables. A plugin of its own: DuckDB's bundle is large (about
 * 35 MB, fetched from this site when the panel first opens), and hosts that should not carry it
 * leave the plugin out.
 */
import { defineAsyncComponent } from 'vue';
import type { ViewerPlugin } from './types';

const SqlPanel = defineAsyncComponent(() => import('../components/SqlPanel.vue'));

export const sqlPlugin: ViewerPlugin = {
  id: 'sql',
  title: 'SQL',
  description: 'Query the point layers and data tables with SQL (DuckDB, in the browser); add results with positions as point layers.',
  panels: [{ id: 'sql', title: 'SQL', icon: 'database', location: 'bottom', component: SqlPanel, order: 20, keys: ['Alt+Digit5'] }],
};
