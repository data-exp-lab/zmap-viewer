/**
 * What runs a command: key presses and device buttons, one table for both. A trigger is a string:
 * `key:<keys>` in tinykeys' notation with physical key codes (`key:$mod+Shift+KeyP`, where `$mod`
 * is Cmd on a Mac and Ctrl elsewhere), or `spacemouse:<button>` (0 is the left button). Commands
 * declare their default triggers; the person's changes are kept in preferences as overrides,
 * trigger to command id, with null for a default they removed.
 */

export type Trigger = `key:${string}` | `spacemouse:${number}`;

export interface Binding {
  trigger: Trigger;
  command: string;
}

export type BindingOverrides = Record<string, string | null>;

/** What the default triggers of a command are made from. */
export interface BindableCommand {
  id: string;
  keys?: readonly string[];
  buttons?: readonly number[];
}

export const MAX_OVERRIDES = 500;
const MODIFIERS = ['$mod', 'Control', 'Meta', 'Alt', 'Shift'] as const;
const MODIFIER_CODES = new Set(['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight', 'OSLeft', 'OSRight']);
const KEY_PRESS = /^(?:(?:\$mod|Control|Meta|Alt|Shift)\+)*[A-Za-z0-9]+$/;

export const keyTrigger = (keys: string): Trigger => `key:${keys}`;
export const buttonTrigger = (button: number): Trigger => `spacemouse:${button}`;

/** A trigger's parts, or null if it is not one: a single key press with modifiers, or a button 0–31. */
export function parseTrigger(t: string): { kind: 'key'; keys: string } | { kind: 'spacemouse'; button: number } | null {
  if (t.startsWith('key:')) {
    const keys = t.slice(4);
    return keys.length <= 64 && KEY_PRESS.test(keys) ? { kind: 'key', keys } : null;
  }
  const m = /^spacemouse:(\d{1,2})$/.exec(t);
  return m && Number(m[1]) < 32 ? { kind: 'spacemouse', button: Number(m[1]) } : null;
}

/** Every command's default bindings. A trigger two commands claim goes to the first. */
export function defaultBindings(commands: readonly BindableCommand[]): Binding[] {
  const out: Binding[] = [];
  const taken = new Set<string>();
  for (const c of commands) {
    const triggers = [...(c.keys ?? []).map(keyTrigger), ...(c.buttons ?? []).map(buttonTrigger)];
    for (const trigger of triggers) {
      if (taken.has(trigger) || !parseTrigger(trigger)) continue;
      taken.add(trigger);
      out.push({ trigger, command: c.id });
    }
  }
  return out;
}

/** Trigger to command: the defaults with the person's overrides on top. */
export function resolveBindings(defaults: readonly Binding[], overrides: Readonly<BindingOverrides>): Map<Trigger, string> {
  const map = new Map<Trigger, string>(defaults.map((b) => [b.trigger, b.command]));
  for (const [trigger, command] of Object.entries(overrides)) {
    if (!parseTrigger(trigger)) continue;
    if (command === null) map.delete(trigger as Trigger);
    else map.set(trigger as Trigger, command);
  }
  return map;
}

/** The triggers of one command, keys first. */
export function triggersFor(bindings: ReadonlyMap<Trigger, string>, command: string): Trigger[] {
  return [...bindings].filter(([, c]) => c === command).map(([t]) => t).sort((a, b) => (a.startsWith('key:') === b.startsWith('key:') ? 0 : a.startsWith('key:') ? -1 : 1));
}

/** Overrides that bind `trigger` to `command` (null: to nothing), dropping one that only restates the default. */
export function setBinding(overrides: Readonly<BindingOverrides>, defaults: readonly Binding[], trigger: Trigger, command: string | null): BindingOverrides {
  const next = { ...overrides };
  const fallback = defaults.find((b) => b.trigger === trigger)?.command ?? null;
  if (command === fallback) delete next[trigger];
  else next[trigger] = command;
  return next;
}

/** Overrides from untrusted JSON (localStorage): only valid triggers and command ids. */
export function readOverrides(value: unknown): BindingOverrides {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const out: BindingOverrides = {};
  for (const [trigger, command] of Object.entries(value).slice(0, MAX_OVERRIDES)) {
    if (!parseTrigger(trigger)) continue;
    if (command === null || (typeof command === 'string' && command.length > 0 && command.length <= 128)) out[trigger] = command;
  }
  return out;
}

export interface KeyLike {
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/** The keys of a key press, as a binding records them; null for a modifier alone. */
export function keysFromEvent(e: KeyLike, mac: boolean): string | null {
  if (!e.code || MODIFIER_CODES.has(e.code)) return null;
  const mods: string[] = [];
  if (mac ? e.metaKey : e.ctrlKey) mods.push('$mod');
  if (mac ? e.ctrlKey : e.metaKey) mods.push(mac ? 'Control' : 'Meta');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  return [...mods, e.code].join('+');
}

/** Whether a key binding has a modifier besides Shift: those also work while typing in a field. */
export function hasCommandModifier(keys: string): boolean {
  return /(^|\+)(\$mod|Control|Meta|Alt)\+/.test(keys);
}

const CODE_LABELS: Record<string, string> = {
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Equal: '=',
  Backquote: '`',
  Space: 'Space',
  Escape: 'Esc',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
};

function codeLabel(code: string): string {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad/.test(code)) return `Num ${code.slice(6)}`;
  return CODE_LABELS[code] ?? code;
}

/** How a trigger reads: `Ctrl+Shift+P` (or `⌘⇧P` on a Mac), `SpaceMouse button 1`. */
export function triggerLabel(trigger: string, mac: boolean): string {
  const t = parseTrigger(trigger);
  if (!t) return trigger;
  if (t.kind === 'spacemouse') return `SpaceMouse button ${t.button + 1}`;
  const parts = t.keys.split('+');
  const code = parts.pop()!;
  const names: Record<(typeof MODIFIERS)[number], [string, string]> = {
    $mod: ['⌘', 'Ctrl'],
    Control: ['⌃', 'Ctrl'],
    Meta: ['⌘', 'Win'],
    Alt: ['⌥', 'Alt'],
    Shift: ['⇧', 'Shift'],
  };
  const mods = parts.map((m) => names[m as (typeof MODIFIERS)[number]]?.[mac ? 0 : 1] ?? m);
  return mac ? [...mods, codeLabel(code)].join('') : [...mods, codeLabel(code)].join('+');
}

export function isMac(nav: { platform?: string; userAgent?: string } = typeof navigator === 'undefined' ? {} : navigator): boolean {
  return /Mac|iPhone|iPad/.test(nav.platform ?? '') || /Mac OS X/.test(nav.userAgent ?? '');
}
