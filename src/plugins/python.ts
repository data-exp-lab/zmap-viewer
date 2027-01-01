/**
 * Python (Pyodide) on the scene's layers. A plugin of its own so that hosts that should not bundle
 * it (the notebook widget, which has real Python next to it) leave it out.
 */
import { GENERATE_PYTHON, PYTHON_SCRIPT } from '../modifiers/templates';
import { PYTHON_ITEM_MENU } from './itemMenu';
import { CUSTOM_PYTHON } from '../modifiers/steps';
import { PYTHON_CHARTS } from '../charts/python';
import { defineAsyncComponent } from 'vue';
import type { ViewerPlugin } from './types';

// Its own chunk: CodeMirror and the Pyodide loader are fetched when the panel first opens.
const PythonPanel = defineAsyncComponent(() => import('../components/PythonPanel.vue'));

export const pythonPlugin: ViewerPlugin = {
  id: 'python',
  title: 'Python',
  description:
    'Work on the layers in Python, in the browser (Pyodide), and download the session as a script. Python runs with the page’s own access: it can read everything loaded and send it over the internet. Python that comes with a view or from the assistant asks before it runs.',
  modifierTemplates: [PYTHON_SCRIPT, GENERATE_PYTHON],
  itemMenu: [...PYTHON_ITEM_MENU],
  stackSteps: [CUSTOM_PYTHON],
  chartTypes: [...PYTHON_CHARTS],
  panels: [{ id: 'python', title: 'Python', icon: 'python', location: 'bottom', component: PythonPanel, order: 10, keys: ['Alt+Digit4'] }],
};
