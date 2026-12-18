import type { ViewerContext } from './types';

/** Asks for a new name for a script, group, chart…; null when cancelled. Empty names are refused. */
export function askName(ctx: ViewerContext, what: string, current: string): Promise<string | null> {
  return ctx.commands.prompt({ title: `Rename the ${what}`, value: current, ok: 'Rename', validate: (v) => (v.trim() ? '' : `A ${what} needs a name.`) });
}
