import type { DataType } from '../data/dataTypes';
import type {
  CommandContribution,
  CommandGroup,
  PanelContribution,
  PanelLocation,
  SettingsContribution,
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

  /** An enabled plugin's data type, by id. */
  dataType(id: string): DataType | undefined {
    return this.active.flatMap((p) => p.dataTypes ?? []).find((t) => t.id === id);
  }

  panel(id: string): PanelContribution | undefined {
    return this.active.flatMap((p) => p.panels ?? []).find((c) => c.id === id);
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
