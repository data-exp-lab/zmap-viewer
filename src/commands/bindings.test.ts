import { describe, expect, it } from 'vitest';
import {
  buttonTrigger,
  defaultBindings,
  hasCommandModifier,
  keysFromEvent,
  keyTrigger,
  parseTrigger,
  readOverrides,
  resolveBindings,
  setBinding,
  triggerLabel,
  triggersFor,
} from './bindings';

const commands = [
  { id: 'palette', keys: ['$mod+Shift+KeyP', '$mod+KeyK'] },
  { id: 'reset-camera', keys: ['Home'], buttons: [1] },
  { id: 'face-north', keys: ['KeyN'], buttons: [0] },
  { id: 'other', keys: ['KeyN', 'not a key!'] },
];

describe('bindings', () => {
  it('collects defaults, first claim wins, invalid triggers dropped', () => {
    const d = defaultBindings(commands);
    expect(d.map((b) => `${b.trigger}=${b.command}`)).toEqual([
      'key:$mod+Shift+KeyP=palette',
      'key:$mod+KeyK=palette',
      'key:Home=reset-camera',
      'spacemouse:1=reset-camera',
      'key:KeyN=face-north',
      'spacemouse:0=face-north',
    ]);
  });

  it('applies overrides: rebinding, removing, and leaving out invalid ones', () => {
    const d = defaultBindings(commands);
    const map = resolveBindings(d, { 'spacemouse:0': 'palette', 'key:Home': null, 'key:F1': 'palette', bogus: 'x' });
    expect(triggersFor(map, 'palette')).toEqual(['key:$mod+Shift+KeyP', 'key:$mod+KeyK', 'key:F1', 'spacemouse:0']);
    expect(triggersFor(map, 'reset-camera')).toEqual(['spacemouse:1']);
    expect(triggersFor(map, 'face-north')).toEqual(['key:KeyN']);
  });

  it('keeps overrides minimal', () => {
    const d = defaultBindings(commands);
    let o = setBinding({}, d, keyTrigger('KeyN'), null);
    expect(o).toEqual({ 'key:KeyN': null });
    o = setBinding(o, d, keyTrigger('KeyN'), 'face-north');
    expect(o).toEqual({});
    expect(setBinding({}, d, buttonTrigger(4), 'palette')).toEqual({ 'spacemouse:4': 'palette' });
  });

  it('reads stored overrides defensively', () => {
    expect(readOverrides({ 'key:KeyX': 'a', 'key:Shift+KeyY': null, 'spacemouse:40': 'b', 'key:<script>': 'c', 'key:KeyZ': 3 })).toEqual({ 'key:KeyX': 'a', 'key:Shift+KeyY': null });
    expect(readOverrides([1])).toEqual({});
    expect(readOverrides(null)).toEqual({});
  });

  it('parses triggers', () => {
    expect(parseTrigger('key:$mod+Alt+Digit1')).toEqual({ kind: 'key', keys: '$mod+Alt+Digit1' });
    expect(parseTrigger('spacemouse:31')).toEqual({ kind: 'spacemouse', button: 31 });
    expect(parseTrigger('spacemouse:32')).toBeNull();
    expect(parseTrigger('key:a b')).toBeNull();
  });
});

describe('keys from events and labels', () => {
  const ev = (code: string, mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>> = {}) => ({ code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });

  it('records $mod as Cmd on a Mac and Ctrl elsewhere', () => {
    expect(keysFromEvent(ev('KeyP', { ctrlKey: true, shiftKey: true }), false)).toBe('$mod+Shift+KeyP');
    expect(keysFromEvent(ev('KeyP', { metaKey: true, shiftKey: true }), true)).toBe('$mod+Shift+KeyP');
    expect(keysFromEvent(ev('KeyP', { ctrlKey: true }), true)).toBe('Control+KeyP');
    expect(keysFromEvent(ev('ShiftLeft', { shiftKey: true }), false)).toBeNull();
  });

  it('labels triggers for each platform', () => {
    expect(triggerLabel('key:$mod+Shift+KeyP', false)).toBe('Ctrl+Shift+P');
    expect(triggerLabel('key:$mod+Shift+KeyP', true)).toBe('⌘⇧P');
    expect(triggerLabel('key:$mod+Comma', false)).toBe('Ctrl+,');
    expect(triggerLabel('spacemouse:0', false)).toBe('SpaceMouse button 1');
  });

  it('tells which bindings work while typing', () => {
    expect(hasCommandModifier('$mod+KeyK')).toBe(true);
    expect(hasCommandModifier('Shift+KeyN')).toBe(false);
    expect(hasCommandModifier('KeyN')).toBe(false);
  });
});

describe('device buttons', async () => {
  const { captureNextButton, emitDeviceButton, onDeviceButton } = await import('./deviceButtons');
  it('go to listeners, except a press taken for binding', async () => {
    const seen: number[] = [];
    const off = onDeviceButton((p) => seen.push(p.button));
    emitDeviceButton({ device: 'spacemouse', button: 0 });
    const next = captureNextButton();
    emitDeviceButton({ device: 'spacemouse', button: 3 });
    expect(await next.press).toEqual({ device: 'spacemouse', button: 3 });
    emitDeviceButton({ device: 'spacemouse', button: 1 });
    const cancelled = captureNextButton();
    cancelled.cancel();
    expect(await cancelled.press).toBeNull();
    emitDeviceButton({ device: 'spacemouse', button: 2 });
    off();
    expect(seen).toEqual([0, 1, 2]);
  });
});
