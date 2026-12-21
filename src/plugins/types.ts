/**
 * What a plugin can add to the viewer: panels (in the side bar, the bottom dock), commands (in the
 * toolbar and the command list), sections of the settings, and data types (how a kind of data is
 * read into a layer and offered for analysis; see src/data/dataTypes.ts). The viewer's own panels and commands
 * are plugins too (builtin.ts), so a new tool is added the same way whether or not it ships with
 * the viewer. Components get the {@link ViewerContext} as their `ctx` prop.
 */
import type { StepType } from '../modifiers/steps';
import type { ChartType } from '../charts/types';
import type { Component, Ref } from 'vue';
import type { SkippedFile } from '../data/autoLayout';
import type { DataType } from '../data/dataTypes';
import type { ModifierTemplate } from '../modifiers/templates';
import type { ColumnTable } from '@data-exp-lab/tables';
import type { HoleSchema } from '@data-exp-lab/formats';
import type { Change, ViewerDocument } from '../model/document';
import type { RemoteSource } from '@data-exp-lab/remote';
import type { DocumentStore } from '../model/store';
import type { EngineStatus, SceneEngine } from '../scene/engine';
import type { Preferences } from '../settings';
import type { Theme, ThemeChoice } from '../theme';

/** What panels can ask for besides document changes. */
export interface PanelActions {
  set(path: string[], value: unknown): void;
  /** Several changes as one. */
  apply(changes: Change[]): void;
  resetCamera(): void;
  fetchRemote(id: string): void;
  checkRemote(id: string): void;
  cancelRemote(id: string): void;
  /** Keeps what a remote layer has fetched as a layer of its own (it is fetched again for saved views). */
  keepFetch(id: string): void;
  /** Takes out a kept fetch. */
  removeFetched(id: string): void;
  /** Removes a layer added at run time. */
  removeLayer(id: string): void;
  /** Opens another dataset folder. */
  browse(): void;
  saveView(saveAs?: boolean): void;
  /** Asks for a saved view to open: the desktop app's dialog, or the file picker. */
  pickView(): void;
  /** Asks for files to open one by one: tables, hole tables, grids (ZMAP, ESRI ASCII, Surfer, GeoTIFF). */
  pickFiles(): void;
  /** Opens files one by one, not as a dataset folder (#101). */
  openFiles(files: readonly File[]): Promise<void>;
  openView(file: File): void;
  copyViewLink(): Promise<void>;
  /** Opens the log view of the selected holes. */
  showLogs(): void;
  /** Says something in the toolbar's message, as opening files does. */
  say(message: string): void;
  /** Moves the camera to frame these layers. */
  frameLayers(ids: string[]): void;
}

export type PanelLocation = 'side' | 'bottom';

export interface PanelContribution {
  id: string;
  title: string;
  /** What it shows, for its tooltip and the palette. */
  description?: string;
  /** A name from Icon.vue. */
  icon: string;
  location: PanelLocation;
  /** Gets `ctx`; may emit `close`. Load large panels with defineAsyncComponent. */
  component: Component;
  /** Lower comes first; the default is 100. */
  order?: number;
  /** Whether to offer the panel now; offered always when absent. */
  when?(ctx: ViewerContext): boolean;
  /** Default keys of its show-or-hide command (`panel:<id>`); see {@link CommandContribution.keys}. */
  keys?: readonly string[];
}

/** Where a command is shown in the toolbar. */
export type CommandGroup = 'file' | 'view' | 'tools';

export interface CommandContribution {
  id: string;
  title: string;
  icon?: string;
  group: CommandGroup;
  /** A longer description, for the tooltip. */
  description?: string;
  order?: number;
  run(ctx: ViewerContext): void | Promise<void>;
  /** Shown but greyed out when false. */
  enabled?(ctx: ViewerContext): boolean;
  /** Left out when false: for commands that make no sense in this host. */
  when?(ctx: ViewerContext): boolean;
  /** Default key bindings, in tinykeys' notation with key codes: `$mod+Shift+KeyP` (`$mod` is Cmd on a Mac, Ctrl elsewhere). */
  keys?: readonly string[];
  /** Default SpaceMouse buttons, by number (0 is the left button). */
  buttons?: readonly number[];
  /** Shown in the toolbar unless false; every command is in the command palette. `'icon'` shows it there without its title. */
  toolbar?: boolean | 'icon';
  /** Its keys are left to a text field while typing in one, even with Ctrl or Cmd (undo, say, which a field has of its own). */
  notWhileTyping?: boolean;
}

/** Running commands by id, and what triggers them (keys and device buttons; see src/commands/bindings.ts). */
/** A question for {@link CommandService.prompt}. */
export interface PromptOptions {
  title: string;
  description?: string;
  /** The answer it starts with (selected, so typing replaces it). */
  value?: string;
  placeholder?: string;
  /** The button's text; OK by default. */
  ok?: string;
  /** A problem with an answer, said under the field, or '' when it will do. */
  validate?: (value: string) => string;
}

export interface CommandService {
  /** Runs an offered, enabled command; false if there is none. */
  run(id: string): boolean;
  /** Its triggers, keys first, as the person's bindings have them. */
  triggers(id: string): readonly string[];
  /** How a trigger reads on this platform. */
  label(trigger: string): string;
  openPalette(): void;
  /** Asks the person for a line of text; null if they cancel. One question at a time: a second waits. */
  prompt(options: PromptOptions): Promise<string | null>;
  /** Every command there is, for listing bindings. */
  list(): readonly { id: string; title: string; category: string; description: string }[];
  /** The command a trigger runs now, if any. */
  commandFor(trigger: string): string | undefined;
  /** Binds a trigger to a command, or to nothing with null; kept in the preferences. */
  bind(trigger: string, command: string | null): void;
  /** Back to every command's default bindings. */
  resetBindings(): void;
}

export interface SettingsContribution {
  id: string;
  title: string;
  /** Gets `ctx`. */
  component: Component;
  order?: number;
  when?(ctx: ViewerContext): boolean;
}

export interface ViewerPlugin {
  id: string;
  title: string;
  description?: string;
  /** Built-in plugins cannot be turned off in the settings. */
  builtin?: boolean;
  panels?: PanelContribution[];
  commands?: CommandContribution[];
  settings?: SettingsContribution[];
  /** Data types, by id; a dataset's layout names one for each entry of its `data`. */
  dataTypes?: DataType[];
  /** Layouts of drilled-hole tables (see HoleSchema); a hole set names one, or one is found from its columns. */
  holeSchemas?: HoleSchema[];
  /** Templates for new modifiers (see docs/data-model.md). */
  modifierTemplates?: ModifierTemplate[];
  /** Things to do with a SQL result, shown as buttons in the SQL panel. */
  sqlResultActions?: SqlResultAction[];
  /** Entries of the menu a right-click on an item of the layer tree opens. */
  itemMenu?: ItemMenuEntry[];
  /** Types of step for items' modifier stacks. */
  stackSteps?: StepType[];
  /** Types of chart for the Charts panel. */
  chartTypes?: ChartType[];
}

/** What a right-click in the layer tree was on: a layer, a group of the person's, a hole set, a table or a script. */
export interface TreeItem {
  type: 'layer' | 'group' | 'set' | 'script' | 'table';
  id: string;
}

export interface ItemMenuEntry {
  id: string;
  /** Its text; a function for one that depends on the item ("Show" or "Hide"). */
  title: string | ((item: TreeItem, ctx: ViewerContext) => string);
  /** Entries of a section are together, sections apart: view, edit, data, then remove. */
  section: 'view' | 'edit' | 'data' | 'remove';
  order?: number;
  /** Whether it is offered for this item; always when not given. */
  when?(item: TreeItem, ctx: ViewerContext): boolean;
  /** A submenu: its entries, made for the item. */
  submenu?(item: TreeItem, ctx: ViewerContext): { id: string; title: string; run(): void | Promise<void> }[];
  run?(item: TreeItem, ctx: ViewerContext): void | Promise<void>;
}

/** A SQL query's result, as result actions get it. */
export interface SqlResult {
  table: ColumnTable;
  query: string;
  /** The layers' tables the query names. */
  tables: readonly string[];
}

export interface SqlResultAction {
  id: string;
  title: string;
  description?: string;
  /** Why it cannot be done with this result (shown on the greyed-out button); null when it can. */
  unavailable?(result: SqlResult, ctx: ViewerContext): string | null;
  /** Does it; what it returns is shown under the query. */
  run(result: SqlResult, ctx: ViewerContext): Promise<string | void> | string | void;
}

/** Opening and closing panels. A side panel and a bottom panel can be open at once, one of each. */
export interface Workspace {
  open(panelId: string): void;
  close(panelId: string): void;
  toggle(panelId: string): void;
  isOpen(panelId: string): boolean;
  openSettings(section?: string): void;
}

/** What the host knows that panels may need. */
export interface HostInfo {
  /** Inside another app, such as a notebook: no folder loading and no links to this page. */
  embedded: boolean;
  /** The desktop app, which saves scenes rather than views. */
  desktop: boolean;
  datasetName: string;
  /** Files of the dataset folder that could not be read. */
  skippedFiles: SkippedFile[];
  /** Remote layers offered. */
  sources: RemoteSource<object>[];
}

export interface ViewerContext {
  readonly store: DocumentStore;
  readonly doc: Readonly<Ref<ViewerDocument>>;
  readonly status: Readonly<Ref<EngineStatus | null>>;
  /** The current scene; a new one is made when another dataset is opened. */
  engine(): SceneEngine | null;
  readonly actions: PanelActions;
  readonly theme: Readonly<Ref<Theme>>;
  /** Null when the host does not let the viewer choose (a notebook follows its own theme). */
  readonly themeChoice: Readonly<Ref<ThemeChoice | null>>;
  setThemeChoice(choice: ThemeChoice): void;
  readonly preferences: Readonly<Ref<Preferences>>;
  setPreference<K extends keyof Preferences>(key: K, value: Preferences[K]): void;
  readonly workspace: Workspace;
  readonly commands: CommandService;
  readonly host: HostInfo;
  /** A problem with the last view opened or saved, or a confirmation. */
  readonly viewMessage: Readonly<Ref<string>>;
  /** Every plugin offered, on or off, for the settings. */
  readonly plugins: readonly ViewerPlugin[];
  /** Enabled plugins' modifier templates and hole schemas. */
  modifierTemplates(): ModifierTemplate[];
  sqlResultActions(): SqlResultAction[];
  itemMenu(): ItemMenuEntry[];
  stackSteps(): StepType[];
  chartTypes(): ChartType[];
  holeSchemas(): HoleSchema[];
  /** Whether a plugin is offered and turned on. */
  pluginEnabled(id: string): boolean;
}
