import type { StepType } from '../modifiers/steps';
import type { ChartType } from '../charts/types';
import type { ModifierTemplate } from '../modifiers/templates';
import type { DataType } from '../data/dataTypes';
import type { HoleSchema } from '@data-exp-lab/formats';
import type {
  CommandContribution,
  CommandGroup,
  PanelContribution,
  PanelLocation,
  SettingsContribution,
  ItemMenuEntry,
  SqlResultAction,
  ViewerContext,
  ViewerPlugin,
} from './types';

const byOrder = <T extends { order?: number }>(a: T, b: T): number => (a.order ?? 100) - (b.order ?? 100);

/**
 * The plugins in use, and what they contribute. Ids must be unique among plugins, and panel,
 * command, settings and data type ids among all of them, so a contribution can be found by id alone.
 * A disabled plugin contributes nothing; built-in plugins cannot be disabled.
 */
export class PluginRegistry {
  private readonly all: ViewerPlugin[] = [];
  private readonly disabled: Set<string>;

  constructor(plugins: readonly ViewerPlugin[] = [], disabled: Iterable<string> = []) {
    this.disabled = new Set(disabled);
    for (const p of plugins) this.register(p);
  }

  register(plugin: ViewerPlugin): void {
    if (this.all.some((p) => p.id === plugin.id)) throw new Error(`Plugin ${plugin.id} is already registered`);
    const taken = new Set(this.all.flatMap(contributionIds));
    const clash = contributionIds(plugin).find((id) => taken.has(id));
    if (clash) throw new Error(`Plugin ${plugin.id}: ${clash} is already contributed by another plugin`);
    const types = new Set(this.all.flatMap((p) => p.dataTypes ?? []).map((t) => t.id));
    const typeClash = (plugin.dataTypes ?? []).find((t) => types.has(t.id));
    if (typeClash) throw new Error(`Plugin ${plugin.id}: data type ${typeClash.id} is already contributed by another plugin`);
    this.all.push(plugin);
  }

  get plugins(): readonly ViewerPlugin[] {
    return this.all;
  }

  isEnabled(id: string): boolean {
    const plugin = this.all.find((p) => p.id === id);
    return plugin !== undefined && (plugin.builtin === true || !this.disabled.has(id));
  }

  private get active(): ViewerPlugin[] {
    return this.all.filter((p) => this.isEnabled(p.id));
  }

  panels(location: PanelLocation, ctx: ViewerContext): PanelContribution[] {
    return this.active
      .flatMap((p) => p.panels ?? [])
      .filter((c) => c.location === location && (c.when?.(ctx) ?? true))
      .sort(byOrder);
  }

  /** Enabled plugins' hole schemas: other plugins' before the built-in presets, so theirs win. */
  holeSchemas(): HoleSchema[] {
    const ordered = [...this.active.filter((p) => !p.builtin), ...this.active.filter((p) => p.builtin)];
    return ordered.flatMap((p) => p.holeSchemas ?? []);
  }

  /** Enabled plugins' modifier templates, in plugin order. */
  modifierTemplates(): ModifierTemplate[] {
    return this.active.flatMap((p) => p.modifierTemplates ?? []);
  }

  /** Enabled plugins' chart types, in plugin order. */
  chartTypes(): ChartType[] {
    return this.active.flatMap((p) => p.chartTypes ?? []);
  }

  /** Enabled plugins' types of modifier stack step, in plugin order. */
  stackSteps(): StepType[] {
    return this.active.flatMap((p) => p.stackSteps ?? []);
  }

  /** Enabled plugins' entries of the layer tree's right-click menu, by section and order. */
  itemMenu(): ItemMenuEntry[] {
    const sections = ['view', 'edit', 'data', 'remove'];
    return this.active
      .flatMap((p) => p.itemMenu ?? [])
      .sort((a, b) => sections.indexOf(a.section) - sections.indexOf(b.section) || (a.order ?? 100) - (b.order ?? 100));
  }

  /** Enabled plugins' SQL result actions, in plugin order. */
  sqlResultActions(): SqlResultAction[] {
    return this.active.flatMap((p) => p.sqlResultActions ?? []);
  }

  /** An enabled plugin's data type, by id. */
  dataType(id: string): DataType | undefined {
    return this.active.flatMap((p) => p.dataTypes ?? []).find((t) => t.id === id);
  }

  panel(id: string): PanelContribution | undefined {
    return this.active.flatMap((p) => p.panels ?? []).find((c) => c.id === id);
  }

  /**
   * Every command, with the plugin it comes from: those contributed, then one to show or hide each
   * panel (`panel:<id>`). With `ctx`, only those offered there (`when`); without, all of them, for
   * default bindings.
   */
  allCommands(ctx?: ViewerContext): { command: CommandContribution; plugin: ViewerPlugin }[] {
    const out: { command: CommandContribution; plugin: ViewerPlugin }[] = [];
    for (const plugin of this.active) {
      for (const command of plugin.commands ?? []) if (!ctx || (command.when?.(ctx) ?? true)) out.push({ command, plugin });
    }
    for (const plugin of this.active) {
      for (const panel of plugin.panels ?? []) {
        if (ctx && !(panel.when?.(ctx) ?? true)) continue;
        const command: CommandContribution = {
          id: `panel:${panel.id}`,
          title: `${panel.title} panel`,
          description: panel.description ? `Show or hide: ${panel.description}` : `Show or hide the ${panel.title} panel`,
          icon: panel.icon,
          group: 'view',
          toolbar: false,
          keys: panel.keys,
          run: (c) => c.workspace.toggle(panel.id),
        };
        out.push({ command, plugin });
      }
    }
    return out;
  }

  commands(ctx: ViewerContext, group?: CommandGroup): CommandContribution[] {
    return this.active
      .flatMap((p) => p.commands ?? [])
      .filter((c) => (group === undefined || c.group === group) && (c.when?.(ctx) ?? true))
      .sort(byOrder);
  }

  command(id: string): CommandContribution | undefined {
    return this.active.flatMap((p) => p.commands ?? []).find((c) => c.id === id);
  }

  settings(ctx: ViewerContext): SettingsContribution[] {
    return this.active
      .flatMap((p) => p.settings ?? [])
      .filter((c) => c.when?.(ctx) ?? true)
      .sort(byOrder);
  }
}

function contributionIds(p: ViewerPlugin): string[] {
  return [...(p.panels ?? []), ...(p.commands ?? []), ...(p.settings ?? [])].map((c) => c.id);
}
