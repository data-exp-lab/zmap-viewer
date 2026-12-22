# Plugins

Everything in the workbench besides the scene is contributed by plugins:
- the panels in the side bar and the bottom dock;
- the toolbar's commands;
- the sections of Settings;
- data types: how a kind of data named in a dataset's `layout.json` is read into a layer and offered for analysis (see [`data-plugins.md`](data-plugins.md)). The built-in `point-tables` plugin reads CSV and TSV tables of points, and `shapefiles` reads ESRI point shapefiles.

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

### Layer tree menu entries

`itemMenu` adds entries to the menu a right-click on the layer tree opens. The item is a layer, one of the person's groups, a hole set or a script (`{type, id}`). Entries sit in sections (`view`, `edit`, `data`, `remove`, in that order), by `order` within one. `when` offers an entry for some items only. `title` can be a function, and `submenu` gives the entries of a submenu:

```ts
itemMenu: [
  {
    id: 'measure-from',
    title: 'Measure from here',
    section: 'data',
    when: (item) => item.type === 'layer',
    run: (item, ctx) => { /* … */ },
  },
],
```

`itemLayers(item, ctx)` (in `src/plugins/itemMenu.ts`) gives the layers an item stands for. A selected layer stands for the whole selection.

### Chart types

`chartTypes` adds kinds of chart to the Charts panel (`ChartType` in `src/charts/types.ts`). A chart type has:
- typed `params`, drawn as fields as a stack step's are;
- an optional `start(ctx)`, which gives the parameters a new chart starts with;
- `render(params, env)`, which gives a Vega-Lite spec, an SVG picture, or a message. `env.python` runs a chart script.
- or, for a chart interactive in its own ways, a `component` (given `ctx`) that is the chart;
- an optional `pinned` (a label, and `when`): the panel then always lists one chart of the type first, with nothing saved. The strip logs are such a chart.

### Modifier stack steps

`stackSteps` adds types of step to items' modifier stacks (`StepType` in `src/modifiers/steps.ts`). A step type has:
- `kinds`: what it applies to (`table`, `points`);
- typed `params`, which the stack editor draws as fields: a column, columns, a number (with a slider when its range is small), text, a choice, true or false, or code;
- `run(input, params, env)`, which gives its result as a `ColumnTable`. `env.sql` and `env.python` run DuckDB and Python, each only when its plugin is on;
- an optional `summary`, a few words for the card's header.

```ts
stackSteps: [
  {
    id: 'clip-z',
    title: 'Clip elevations',
    description: 'Keeps points between two elevations.',
    kinds: ['points'],
    params: [
      { name: 'low', label: 'From', kind: 'number', default: -1000 },
      { name: 'high', label: 'To', kind: 'number', default: 1000 },
    ],
    run: (input, p, env) => env.sql(input, `SELECT * FROM input WHERE z BETWEEN ${p.low} AND ${p.high}`),
  },
],
```

### Hole schemas

A plugin that knows a family of drilled-hole tables contributes a `HoleSchema` (from `@data-exp-lab/formats`). It gives each role's column names, the columns to ignore, the depth unit, the CRS of x/y, the properties to list first, and the column signatures that recognise the tables:

```ts
holeSchemas: [
  {
    id: 'my-survey',
    title: 'My survey boreholes',
    columns: { hole: ['WELL_NO'], x: ['EAST'], y: ['NORTH'], from: ['TOP_FT'], to: ['BOT_FT'], elevation: ['KB'] },
    ignore: ['TOP_M', 'BOT_M'],
    unit: 'ft',
    crs: 'EPSG:26915',
    preferred: ['UNIT'],
    recognize: [['WELL_NO', 'TOP_FT', 'BOT_FT'], ['WELL_NO', 'EAST', 'NORTH']],
  },
],
```

Tables with `azimuth` and `inclination` columns (or a schema's names for those roles) give holes a path. Inclination is in degrees from horizontal, -90 straight down; `verticalInclination` names another value that means straight down (some tables use 0).

A layout's hole set names a schema by id, or the first schema whose signatures every table matches is used. Schemas from other plugins are tried before the built-in presets (`HOLE_SCHEMAS`, such as `isgs-geostorm`).

### Commands, keys and buttons

Every command is in the **command palette** (Ctrl+Shift+P or Ctrl+K, ⌘ on a Mac, or F1, or "Commands" in the toolbar). The palette finds commands by fuzzy matching on title, plugin and description, and shows their bindings. Each panel also gets a command that shows or hides it (`panel:<id>`).

A command declares its default bindings:
- `keys`: tinykeys notation with physical key codes, such as `$mod+Shift+KeyP` (`$mod` is Cmd on a Mac and Ctrl elsewhere).
- `buttons`: SpaceMouse button numbers, 0 being the left button.

Panels take `keys` for their show-or-hide command. `toolbar: false` keeps a command out of the toolbar, though it stays in the palette; `toolbar: 'icon'` shows it there as its icon alone (Undo, Redo). `notWhileTyping: true` leaves a command's keys to a text field while typing in one, even with Ctrl or Cmd, for keys a field has a use of its own for (Ctrl+Z).

Keys and device buttons go through one binding table (`src/commands/bindings.ts`): defaults, with the person's changes on top. The changes are kept in preferences, and people edit them in Settings → Shortcuts and buttons by pressing the key or button.

Rules for keys:
- **Plain keys** (no Ctrl, Cmd or Alt) do nothing while typing in a field. Keys with Ctrl, Cmd or Alt work there too, unless the field handled them first.
- **In a notebook,** only keys pressed inside the viewer count, so the notebook's own shortcuts keep working.
- **Navigation keys** (WASD, Q/E, arrows, +/−) move the camera while the scene has the focus. Settings warns when a plain binding uses one.

Components run commands with `ctx.commands.run(id)`.

### Undo

The store keeps the history (`src/model/store.ts`). Changes made with the origins `ui` and `assistant` can be undone; the engine's, a load's, the notebook kernel's and those to `camera` and `selectedLayers` cannot. Changes to the same keys from the same origin within a second are one step, so a slider drag or a run of typing undoes at once. `store.beginGroup(origin, label)` makes everything an origin changes until the returned function is called into one labelled step. Undo applies its changes with the origin `history`, which listeners (sync, the notebook) pass on like any other, and opening a new document starts the history again. A step whose keys something else has removed meanwhile cannot be undone; it is dropped.

### Rules

- **Unique ids.** Plugin ids must be unique. Panel, command, settings and data type ids must be unique across all plugins. The registry throws on a clash. Command ids starting with `panel:` are taken by the panels' commands.
- **Default keys.** Leave keys the browser keeps for itself alone (Ctrl+T, Ctrl+W, Ctrl+N, Ctrl+Tab, Ctrl+1–9), as well as the navigation keys. Prefer a key with a modifier for anything that changes the document.
- **Lazy loading.** Load large components with `defineAsyncComponent`, so the code is fetched when the panel first opens.
- **Turning plugins off.** Settings → Plugins can turn a plugin off. A plugin that is off contributes nothing. Plugins marked `builtin` cannot be turned off.
- **Visibility conditions.** `when` decides whether a contribution is offered at all; the Drill holes command, for example, is offered only when the dataset has holes. `enabled` greys a command out instead.

## The context

Every panel, command and settings component gets a `ViewerContext` (`src/plugins/types.ts`); components receive it as their `ctx` prop. It gives:

- **State:** `doc` (the viewer document), `status` (what the engine derives) and `engine()` (the scene, for picks, holes and extents).
- **Changes:** `store` and `actions`. Changes to the document go through the store, like any other panel's.
- **Commands:** `commands`, to run one by id, read its bindings, or open the palette.
- **Settings:** `preferences` and `setPreference`, for the person's settings; `theme` and `themeChoice`.
- **Panels:** `workspace`, to open and close panels and the settings.
- **Host:** `host`, with the dataset name, whether the viewer is embedded or in the desktop app, and skipped files.

A plugin that keeps settings of its own should add them to `Preferences` (with validation in `readPreferences`) when they are few. Otherwise it should keep them under its own `zmap-viewer:<plugin id>` localStorage key. Settings never go in the viewer document: a saved view or link must look the same to whoever opens it.

## Not yet

- **Packaging.** Plugins are compiled in; there is no loading of third-party code at run time.
- **Remote plugins.** Loading plugins from elsewhere would need a decision about trust, since a plugin can read and change everything the viewer holds.
- **Sharing.** Its controls (only in builds with `VITE_SHARING=1`) still float over the scene rather than being a plugin.
