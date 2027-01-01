import { describe, expect, it } from 'vitest';
import { CodeConsent, DECLINED } from './consent';

const doc = (script: string) => ({ charts: { c1: { label: 'Chart', type: 'altair', params: { script } } } });
const settled = async (p: Promise<void>): Promise<string> =>
  Promise.race([p.then(() => 'ran', (e: Error) => e.message), new Promise<string>((r) => setTimeout(() => r('waiting'), 10))]);

describe('CodeConsent', () => {
  it('runs code the person wrote, undid or sent from their notebook', async () => {
    const c = new CodeConsent();
    c.note(doc('a = 1'), doc(''), 'ui');
    c.note(doc('b = 2'), doc('a = 1'), 'history');
    c.note(doc('k = 3'), doc('b = 2'), 'kernel');
    for (const code of ['a = 1', 'b = 2', 'k = 3']) expect(await settled(c.clear(code))).toBe('ran');
  });

  it('holds code that came with a view until the person agrees', async () => {
    const c = new CodeConsent();
    c.note(doc('send(table("wells"))'), doc(''), 'view');
    const seen: number[] = [];
    c.subscribe((w) => seen.push(w.length));
    const run = c.clear('send(table("wells"))');
    const again = c.clear('send(table("wells"))');
    expect(await settled(run)).toBe('waiting');
    expect(c.waiting()).toEqual([{ code: 'send(table("wells"))', source: 'view' }]);
    c.allow();
    expect(await settled(run)).toBe('ran');
    expect(await settled(again)).toBe('ran');
    expect(c.waiting()).toEqual([]);
    expect(seen).toEqual([1, 1, 0]);
    expect(await settled(c.clear('send(table("wells"))'))).toBe('ran');
  });

  it('holds code from a view link (the scene’s load) and from the assistant', async () => {
    const c = new CodeConsent();
    c.note(doc('x = 1'), doc(''), 'load');
    c.note(doc('y = 2'), doc('x = 1'), 'assistant');
    void c.clear('x = 1');
    void c.clear('y = 2');
    expect(c.waiting()).toEqual([
      { code: 'x = 1', source: 'view' },
      { code: 'y = 2', source: 'assistant' },
    ]);
  });

  it('refuses declined code from then on, but runs it once the person edits it', async () => {
    const c = new CodeConsent();
    c.note(doc('bad()'), doc(''), 'view');
    const run = c.clear('bad()');
    c.decline();
    expect(await settled(run)).toBe(DECLINED);
    expect(await settled(c.clear('bad()'))).toBe(DECLINED);
    c.note(doc('bad() # checked'), doc('bad()'), 'ui');
    expect(await settled(c.clear('bad() # checked'))).toBe('ran');
  });

  it('does not hold code the document already had', async () => {
    const c = new CodeConsent();
    c.note({ ...doc('mine()'), camera: { x: 1 } }, doc('mine()'), 'view');
    expect(await settled(c.clear('mine()'))).toBe('ran');
  });
});
