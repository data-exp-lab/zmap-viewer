/**
 * SQL (DuckDB-WASM) over the layers' tables. A plugin of its own: DuckDB's bundle is large (about
 * 35 MB, fetched from this site when the panel first opens), and hosts that should not carry it
 * leave the plugin out.
 */
import { defineAsyncComponent } from 'vue';
import type { ViewerPlugin } from './types';
import { BUILTIN_TEMPLATES } from '../modifiers/templates';
import { SQL_RESULT_ACTIONS } from '../sql/resultActions';
import { SQL_ITEM_MENU } from './itemMenu';
import { SQL_STEPS } from '../modifiers/steps';

const SqlPanel = defineAsyncComponent(() => import('../components/SqlPanel.vue'));
const ModifiersPanel = defineAsyncComponent(() => import('../components/ModifiersPanel.vue'));

export const sqlPlugin: ViewerPlugin = {
  id: 'sql',
  title: 'SQL',
  description: 'Query the layers and tables with SQL (DuckDB, in the browser); add results with positions as point layers; modifiers that make tables, points or holes from queries.',
  panels: [
    { id: 'sql', title: 'SQL', icon: 'database', location: 'bottom', component: SqlPanel, order: 20, keys: ['Alt+Digit5'] },
    { id: 'modifiers', title: 'Modifiers', icon: 'modifiers', location: 'side', component: ModifiersPanel, order: 30 },
  ],
  modifierTemplates: [...BUILTIN_TEMPLATES],
  sqlResultActions: [...SQL_RESULT_ACTIONS],
  itemMenu: [...SQL_ITEM_MENU],
  stackSteps: [...SQL_STEPS],
};
