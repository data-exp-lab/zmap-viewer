import { describe, expect, it } from 'vitest';
import { PluginRegistry } from './registry';
import type { ViewerContext, ViewerPlugin } from './types';

const ctx = {} as ViewerContext;
const component = {};

const core: ViewerPlugin = {
  id: 'core',
  title: 'Core',
  builtin: true,
  panels: [
    { id: 'scene', title: 'Scene', icon: 'scene', location: 'side', component, order: 10 },
    { id: 'layers', title: 'Layers', icon: 'layers', location: 'side', component, order: 0 },
  ],
  commands: [
    { id: 'reset', title: 'Reset', group: 'view', run: () => undefined },
    { id: 'save', title: 'Save', group: 'file', run: () => undefined, when: () => false },
  ],
  settings: [{ id: 'general', title: 'General', component }],
};
const extra: ViewerPlugin = {
  id: 'extra',
  title: 'Extra',
  panels: [{ id: 'console', title: 'Console', icon: 'python', location: 'bottom', component }],
  commands: [{ id: 'measure', title: 'Measure', group: 'tools', run: () => undefined, order: 1 }],
};

describe('PluginRegistry', () => {
  it('lists panels by location and order', () => {
    const r = new PluginRegistry([core, extra]);
    expect(r.panels('side', ctx).map((p) => p.id)).toEqual(['layers', 'scene']);
    expect(r.panels('bottom', ctx).map((p) => p.id)).toEqual(['console']);
    expect(r.panel('console')?.title).toBe('Console');
  });

  it('leaves out commands whose `when` is false, and filters by group', () => {
    const r = new PluginRegistry([core, extra]);
    expect(r.commands(ctx).map((c) => c.id)).toEqual(['measure', 'reset']);
    expect(r.commands(ctx, 'file')).toEqual([]);
    expect(r.command('save')?.title).toBe('Save');
  });

  it('drops what a disabled plugin contributes, but never a built-in one', () => {
    const r = new PluginRegistry([core, extra], ['extra', 'core']);
    expect(r.isEnabled('extra')).toBe(false);
    expect(r.isEnabled('core')).toBe(true);
    expect(r.panels('bottom', ctx)).toEqual([]);
    expect(r.panel('console')).toBeUndefined();
    expect(r.commands(ctx).map((c) => c.id)).toEqual(['reset']);
    expect(r.settings(ctx).map((s) => s.id)).toEqual(['general']);
    expect(r.plugins.map((p) => p.id)).toEqual(['core', 'extra']);
  });

  it('rejects duplicate plugin and contribution ids', () => {
    const r = new PluginRegistry([core]);
    expect(() => r.register({ id: 'core', title: 'Again' })).toThrow(/already registered/);
    expect(() =>
      r.register({ id: 'other', title: 'Other', commands: [{ id: 'reset', title: 'Reset', group: 'view', run: () => undefined }] }),
    ).toThrow(/reset/);
  });

  it('asks panels whether they are offered', () => {
    let holes = false;
    const r = new PluginRegistry([{ id: 'logs', title: 'Logs', panels: [{ id: 'logs', title: 'Logs', icon: 'logs', location: 'bottom', component, when: () => holes }] }]);
    expect(r.panels('bottom', ctx)).toEqual([]);
    holes = true;
    expect(r.panels('bottom', ctx).map((p) => p.id)).toEqual(['logs']);
  });

  it('finds data types of enabled plugins, and refuses two with one id', () => {
    const type = { id: 'point-table', title: 'Points', kind: 'points' as const, open: async () => Promise.reject(new Error('unused')) };
    const tables: ViewerPlugin = { id: 'tables', title: 'Tables', dataTypes: [type] };
    expect(new PluginRegistry([core, tables]).dataType('point-table')).toBe(type);
    expect(new PluginRegistry([core, tables], ['tables']).dataType('point-table')).toBeUndefined();
    expect(() => new PluginRegistry([tables, { id: 'other', title: 'Other', dataTypes: [type] }])).toThrow('data type point-table');
  });

  it('lists every command with its plugin, and a show-or-hide command per panel', () => {
    const r = new PluginRegistry([core, extra]);
    const all = r.allCommands();
    expect(all.map((e) => `${e.plugin.id}/${e.command.id}`)).toEqual(['core/reset', 'core/save', 'extra/measure', 'core/panel:scene', 'core/panel:layers', 'extra/panel:console']);
    expect(r.allCommands(ctx).map((e) => e.command.id)).not.toContain('save');
    const toggle = all.find((e) => e.command.id === 'panel:console')!.command;
    expect([toggle.title, toggle.toolbar]).toEqual(['Console panel', false]);
    const toggled: string[] = [];
    void toggle.run({ workspace: { toggle: (id: string) => toggled.push(id) } } as unknown as ViewerContext);
    expect(toggled).toEqual(['console']);
  });
});
