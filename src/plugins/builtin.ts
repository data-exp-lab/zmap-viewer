/**
 * The viewer's own panels, commands and settings, contributed the same way any plugin's are.
 */
import { CORE_ITEM_MENU } from './itemMenu';
import { CORE_STEPS } from '../modifiers/steps';
import { defineAsyncComponent } from 'vue';
import LayersPanel from '../components/panels/LayersPanel.vue';
import ScenePanel from '../components/panels/ScenePanel.vue';
import { HOLE_SCHEMAS } from '@data-exp-lab/formats';
import { groupLayers, nextGroupLabel, selectedGroups, ungroup } from '../model/layerGroups';
import { newScript } from '../model/scripts';
import { openScript } from '../components/scriptBuffer';
import { pointTablesPlugin } from './pointTables';
import { shapefilesPlugin } from './shapefiles';
import type { ViewerContext, ViewerPlugin } from './types';

const LogsPanel = defineAsyncComponent(() => import('../components/panels/LogsPanel.vue'));
const settings = {
  info: defineAsyncComponent(() => import('../components/settings/SceneInfo.vue')),
  appearance: defineAsyncComponent(() => import('../components/settings/AppearanceSettings.vue')),
  navigation: defineAsyncComponent(() => import('../components/settings/NavigationSettings.vue')),
  defaults: defineAsyncComponent(() => import('../components/settings/DefaultSettings.vue')),
  plugins: defineAsyncComponent(() => import('../components/settings/PluginSettings.vue')),
  shortcuts: defineAsyncComponent(() => import('../components/settings/ShortcutSettings.vue')),
};

const ready = (ctx: ViewerContext): boolean => ctx.status.value?.phase === 'ready';
const notEmbedded = (ctx: ViewerContext): boolean => !ctx.host.embedded;
const selectedHoles = (ctx: ViewerContext): number => ctx.engine()?.holes(ctx.doc.value.selectedLayers).length ?? 0;

export const corePlugin: ViewerPlugin = {
  id: 'core',
  title: 'Viewer',
  description: 'Layers, scene settings, saved views and the camera.',
  builtin: true,
  // Preset layouts of drilled-hole tables; other plugins add their own.
  holeSchemas: [...HOLE_SCHEMAS],
  panels: [
    { id: 'layers', title: 'Layers', icon: 'layers', location: 'side', component: LayersPanel, order: 0, keys: ['Alt+Digit1'] },
    { id: 'scene', title: 'Scene', icon: 'scene', location: 'side', component: ScenePanel, order: 10, keys: ['Alt+Digit2'] },
  ],
  itemMenu: [...CORE_ITEM_MENU],
  stackSteps: [...CORE_STEPS],
  commands: [
    {
      id: 'open-folder',
      title: 'Open folder',
      icon: 'folder',
      group: 'file',
      description: 'Open a dataset folder',
      order: 0,
      when: notEmbedded,
      keys: ['$mod+Shift+KeyO'],
      run: (ctx) => ctx.actions.browse(),
    },
    {
      id: 'open-files',
      title: 'Open files',
      icon: 'files',
      group: 'file',
      description: 'Open files one by one: CSV tables (hole tables become a hole set), grids (ZMAP, ESRI ASCII, Surfer, GeoTIFF)',
      order: 5,
      enabled: ready,
      keys: ['$mod+Alt+KeyO'],
      run: (ctx) => ctx.actions.pickFiles(),
    },
    {
      id: 'open-view',
      title: 'Open view',
      icon: 'open',
      group: 'file',
      description: 'Open a saved view or scene',
      order: 10,
      enabled: ready,
      keys: ['$mod+KeyO'],
      run: (ctx) => ctx.actions.pickView(),
    },
    {
      id: 'undo',
      title: 'Undo',
      icon: 'undo',
      group: 'file',
      description: 'Take back the last change to the view (not camera moves or the selection)',
      order: 40,
      // Reading the document makes the toolbar look again after every change.
      enabled: (ctx) => (ctx.doc.value, ctx.store.canUndo),
      keys: ['$mod+KeyZ'],
      toolbar: 'icon',
      notWhileTyping: true,
      run: (ctx) => {
        if (!ctx.store.undo()) ctx.actions.say('That change can no longer be undone: what it changed is gone.');
      },
    },
    {
      id: 'redo',
      title: 'Redo',
      icon: 'redo',
      group: 'file',
      description: 'Make the change you took back again',
      order: 41,
      enabled: (ctx) => (ctx.doc.value, ctx.store.canRedo),
      keys: ['$mod+Shift+KeyZ', '$mod+KeyY'],
      toolbar: 'icon',
      notWhileTyping: true,
      run: (ctx) => {
        if (!ctx.store.redo()) ctx.actions.say('That change can no longer be made again.');
      },
    },
    {
      id: 'save-view',
      title: 'Save view',
      icon: 'save',
      group: 'file',
      description: 'Save this view: layers, settings and camera',
      order: 20,
      enabled: ready,
      keys: ['$mod+KeyS'],
      run: (ctx) => ctx.actions.saveView(),
    },
    {
      id: 'copy-link',
      title: 'Copy link',
      icon: 'link',
      group: 'file',
      description: 'Copy a link that opens this view',
      order: 30,
      when: notEmbedded,
      enabled: ready,
      run: (ctx) => ctx.actions.copyViewLink(),
    },
    {
      id: 'reset-camera',
      title: 'Reset camera',
      icon: 'home',
      group: 'view',
      description: 'Back to the starting view of the whole dataset',
      order: 0,
      enabled: ready,
      keys: ['Home'],
      // The right button: Fit, on most models.
      buttons: [1],
      run: (ctx) => ctx.actions.resetCamera(),
    },
    {
      id: 'frame-selection',
      title: 'Zoom to selection',
      icon: 'frame',
      group: 'view',
      description: 'Move the camera to the selected layers',
      order: 10,
      enabled: (ctx) => ready(ctx) && ctx.doc.value.selectedLayers.length > 0,
      keys: ['KeyF'],
      run: (ctx) => ctx.actions.frameLayers([...ctx.doc.value.selectedLayers]),
    },
    {
      id: 'group-selection',
      title: 'Group selected layers',
      icon: 'layers',
      group: 'view',
      toolbar: false,
      description: 'Put the selected layers in a new group, to show, hide and pick them as one',
      enabled: (ctx) => ctx.doc.value.selectedLayers.length > 0,
      keys: ['$mod+KeyG'],
      run: async (ctx) => {
        const layers = [...ctx.doc.value.selectedLayers];
        const label = await ctx.commands.prompt({
          title: 'Name the group',
          description: `${layers.length} layer${layers.length === 1 ? '' : 's'}`,
          value: nextGroupLabel(ctx.doc.value),
          ok: 'Group',
          validate: (v) => (v.trim() ? '' : 'A group needs a name.'),
        });
        if (label !== null) ctx.store.apply(groupLayers(ctx.doc.value, layers, label).changes, 'ui');
      },
    },
    {
      id: 'new-sql-query',
      title: 'New SQL query',
      icon: 'database',
      group: 'view',
      toolbar: false,
      description: 'A new named query, listed under Scripts and opened in the SQL panel',
      run: (ctx) => {
        const { id, changes } = newScript(ctx.doc.value, 'sql', 'SELECT 1;\n');
        ctx.store.apply(changes, 'ui');
        openScript(ctx, id);
      },
    },
    {
      id: 'new-python-script',
      title: 'New Python script',
      icon: 'python',
      group: 'view',
      toolbar: false,
      description: 'A new named script, listed under Scripts and opened in the Python panel',
      run: (ctx) => {
        const { id, changes } = newScript(ctx.doc.value, 'python', 'from viewer import tables, table\n\nprint(tables())\n');
        ctx.store.apply(changes, 'ui');
        openScript(ctx, id);
      },
    },
    {
      id: 'ungroup-selection',
      title: 'Ungroup',
      icon: 'layers',
      group: 'view',
      toolbar: false,
      description: 'Remove the groups whose layers are all selected; the layers stay',
      enabled: (ctx) => selectedGroups(ctx.doc.value).length > 0,
      keys: ['$mod+Shift+KeyG'],
      run: (ctx) => void ctx.store.apply(ungroup(ctx.doc.value, selectedGroups(ctx.doc.value).map((g) => g.id)), 'ui'),
    },
    {
      id: 'look-down',
      title: 'Look down',
      icon: 'down',
      group: 'view',
      description: 'Look straight down, as on a map',
      order: 20,
      enabled: ready,
      keys: ['KeyT'],
      // The scene's compass and tilt control do this too.
      toolbar: false,
      run: (ctx) => ctx.engine()?.orient(undefined, 90),
    },
    {
      id: 'face-north',
      title: 'Face north',
      icon: 'north',
      group: 'view',
      order: 30,
      enabled: ready,
      keys: ['KeyN'],
      // The scene's compass and tilt control do this too.
      toolbar: false,
      buttons: [0],
      run: (ctx) => ctx.engine()?.orient(0),
    },
    {
      id: 'measure',
      title: 'Measure',
      icon: 'measure',
      group: 'view',
      description: 'Click points in the scene to measure along them: distances along the ground and in straight lines, the change in elevation, the bearing and the plunge',
      order: 35,
      enabled: ready,
      keys: ['KeyM'],
      run: (ctx) => {
        const engine = ctx.engine();
        engine?.setMeasuring(!engine.status.measure.active);
      },
    },
    {
      id: 'clear-measurement',
      title: 'Clear the measurement',
      icon: 'measure',
      group: 'view',
      description: 'Take the measured path out of the view',
      order: 36,
      enabled: (ctx) => ctx.doc.value.measurement.points.length > 0,
      toolbar: false,
      run: (ctx) => ctx.actions.set(['measurement'], { points: [], on: [] }),
    },
    {
      id: 'toggle-scale-bar',
      title: 'Show or hide the scale bar',
      icon: 'ruler',
      group: 'view',
      description: 'A striped post with elevations, and arms that measure distance along the ground',
      order: 40,
      enabled: ready,
      keys: ['KeyB'],
      toolbar: false,
      run: (ctx) => ctx.actions.set(['scene', 'scaleBar', 'visible'], !ctx.doc.value.scene.scaleBar.visible),
    },
    {
      id: 'command-palette',
      title: 'Command palette',
      icon: 'command',
      group: 'tools',
      description: 'Find and run any command',
      toolbar: false,
      keys: ['$mod+Shift+KeyP', '$mod+KeyK', 'F1'],
      run: (ctx) => ctx.commands.openPalette(),
    },
    {
      id: 'open-settings',
      title: 'Settings',
      icon: 'settings',
      group: 'tools',
      description: 'Preferences, shortcuts and plugins',
      toolbar: false,
      keys: ['$mod+Comma'],
      run: (ctx) => ctx.workspace.openSettings(),
    },
    {
      id: 'keyboard-shortcuts',
      title: 'Shortcuts and buttons',
      icon: 'command',
      group: 'tools',
      description: 'See and change what keys and SpaceMouse buttons do',
      toolbar: false,
      run: (ctx) => ctx.workspace.openSettings('shortcuts'),
    },
  ],
  settings: [
    { id: 'info', title: 'Scene information', component: settings.info, order: 0 },
    { id: 'appearance', title: 'Appearance', component: settings.appearance, order: 10 },
    { id: 'navigation', title: 'Navigation', component: settings.navigation, order: 20 },
    { id: 'shortcuts', title: 'Shortcuts and buttons', component: settings.shortcuts, order: 25 },
    { id: 'defaults', title: 'New datasets', component: settings.defaults, order: 30 },
    { id: 'plugins', title: 'Plugins', component: settings.plugins, order: 1000 },
  ],
};

export const holeLogsPlugin: ViewerPlugin = {
  id: 'hole-logs',
  title: 'Drill holes',
  description: 'Strip logs of the selected drilled holes side by side, with an overview map to pick holes by brushing; first in the Charts panel.',
  chartTypes: [
    {
      id: 'logs',
      title: 'Strip logs',
      description: 'The selected drilled holes side by side.',
      params: [],
      component: LogsPanel,
      // Always there while the scene has holes: nothing to make or set up.
      pinned: { label: 'Strip logs', when: (ctx) => ctx.status.value?.layers.some((l) => l.kind === 'hole') ?? false },
    },
  ],
  commands: [
    {
      id: 'show-logs',
      title: 'Drill holes',
      icon: 'logs',
      group: 'tools',
      description: 'Show strip logs of the selected drilled holes',
      when: (ctx) => ctx.status.value?.layers.some((l) => l.kind === 'hole') ?? false,
      enabled: (ctx) => selectedHoles(ctx) > 0,
      keys: ['Alt+Digit3'],
      run: (ctx) => ctx.actions.showLogs(),
    },
  ],
};

export const chartsPlugin: ViewerPlugin = {
  id: 'charts',
  title: 'Charts',
  // The strip logs are drawn there.
  builtin: true,
  description: 'A panel of charts, each of a type its plugin gives: the strip logs, and Altair and matplotlib scripts with Python.',
  panels: [
    {
      id: 'charts',
      title: 'Charts',
      description: 'Charts of the data',
      icon: 'chart',
      location: 'bottom',
      component: defineAsyncComponent(() => import('../components/panels/ChartsPanel.vue')),
      order: 5,
      keys: ['Alt+Digit6'],
    },
  ],
  commands: [
    {
      id: 'load-example',
      title: 'Load example',
      icon: 'sparkle',
      group: 'tools',
      description: 'Add example charts (linked brushing, a section, a contour map) and a modifier stack, made from what is loaded',
      enabled: (ctx) => ctx.status.value?.phase === 'ready',
      run: (ctx) => loadExample(ctx),
    },
  ],
};

/** Adds the example (see charts/example.ts) and shows its first chart. */
async function loadExample(ctx: ViewerContext): Promise<void> {
  const { buildExample } = await import('../charts/example');
  const { pickedChart, settingsOpen } = await import('../components/chartSelection');
  const example = buildExample(ctx);
  if (!example.changes.length) {
    ctx.actions.say('Nothing to make an example from: load points or surfaces (and turn on Python for its charts).');
    return;
  }
  ctx.actions.apply(example.changes);
  if (example.first) {
    pickedChart.value = example.first;
    settingsOpen.value = false;
    ctx.workspace.open('charts');
  }
  ctx.actions.say(`Example: ${example.made.join(', ')}.`);
}

export const BUILTIN_PLUGINS: readonly ViewerPlugin[] = [corePlugin, holeLogsPlugin, chartsPlugin, pointTablesPlugin, shapefilesPlugin];
