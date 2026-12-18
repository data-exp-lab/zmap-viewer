# Plugins

Everything in the workbench besides the scene is contributed by plugins:
- the panels in the side bar and the bottom dock;
- the toolbar's commands;
- the sections of Settings;
- data types: how a kind of data named in a dataset's `layout.json` is read into a layer and offered for analysis (see [`data-plugins.md`](data-plugins.md)). The built-in `point-tables` plugin reads CSV and TSV tables of points.

The viewer's own panels and commands are plugins too (`src/plugins/builtin.ts`). So a new tool is added the same way whether or not it ships with the viewer, and the shell (`ZmapScene.vue`) has no tool-specific code.

## Writing one

```ts
import { defineAsyncComponent } from 'vue';
import type { ViewerPlugin } from './types';

export const measurePlugin: ViewerPlugin = {
  id: 'measure',
  title: 'Measure',
  description: 'Distances and areas on the surfaces.',
  panels: [
    {
      id: 'measure',
      title: 'Measure',
      icon: 'frame',                 // a name from Icon.vue
      location: 'side',              // or 'bottom', for the dock
      component: defineAsyncComponent(() => import('./MeasurePanel.vue')),
      when: (ctx) => ctx.status.value?.phase === 'ready',
    },
  ],
  commands: [
    {
      id: 'measure-clear',
      title: 'Clear measurements',
      group: 'tools',                // 'file', 'view' or 'tools'
      enabled: (ctx) => /* … */ true,
      run: (ctx) => { /* … */ },
    },
  ],
  settings: [{ id: 'measure-units', title: 'Measurement', component: MeasureSettings }],
};
```

The host passes plugins to `ZmapScene` with `:plugins="[measurePlugin]"`; `App.vue` passes the Python and SQL plugins this way. Hosts that should not bundle a plugin, such as the notebook widget, simply leave it out.

### Rules

- **Unique ids.** Plugin ids must be unique. Panel, command, settings and data type ids must be unique across all plugins. The registry throws on a clash.
- **Lazy loading.** Load large components with `defineAsyncComponent`, so the code is fetched when the panel first opens.
- **Turning plugins off.** Settings → Plugins can turn a plugin off. A plugin that is off contributes nothing. Plugins marked `builtin` cannot be turned off.
- **Visibility conditions.** `when` decides whether a contribution is offered at all; the Logs panel, for example, is offered only when the dataset has holes. `enabled` greys a command out instead.

## The context

Every panel, command and settings component gets a `ViewerContext` (`src/plugins/types.ts`); components receive it as their `ctx` prop. It gives:

- **State:** `doc` (the viewer document), `status` (what the engine derives) and `engine()` (the scene, for picks, holes and extents).
- **Changes:** `store` and `actions`. Changes to the document go through the store, like any other panel's.
- **Settings:** `preferences` and `setPreference`, for the person's settings; `theme` and `themeChoice`.
- **Panels:** `workspace`, to open and close panels and the settings.
- **Host:** `host`, with the dataset name, whether the viewer is embedded or in the desktop app, and skipped files.

A plugin that keeps settings of its own should add them to `Preferences` (with validation in `readPreferences`) when they are few. Otherwise it should keep them under its own `zmap-viewer:<plugin id>` localStorage key. Settings never go in the viewer document: a saved view or link must look the same to whoever opens it.

## Not yet

- **Packaging.** Plugins are compiled in; there is no loading of third-party code at run time.
- **Remote plugins.** Loading plugins from elsewhere would need a decision about trust, since a plugin can read and change everything the viewer holds.
- **Sharing.** Its controls (only in builds with `VITE_SHARING=1`) still float over the scene rather than being a plugin.
