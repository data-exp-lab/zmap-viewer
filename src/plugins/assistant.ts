/**
 * The assistant, in builds made with `VITE_ASSISTANT=1` only (see `src/assistant/config.ts`). Its
 * panel, and the AI SDK with it, load when the panel first opens.
 */
import { defineAsyncComponent } from 'vue';
import type { ViewerPlugin } from './types';

const AssistantPanel = /* @__PURE__ */ defineAsyncComponent(() => import('../components/panels/AssistantPanel.vue'));

export const assistantPlugin: ViewerPlugin = {
  id: 'assistant',
  title: 'Assistant',
  description: "A chat assistant that reads the view and the data and changes the view for you, through this deployment's model gateway.",
  panels: [{ id: 'assistant', title: 'Assistant', icon: 'assistant', location: 'bottom', component: AssistantPanel, order: 40, keys: ['Alt+Digit7'] }],
};
