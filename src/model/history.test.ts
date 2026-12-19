import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultLayerSettings, emptyDocument } from './document';
import { DocumentStore, HISTORY } from './store';

const ve = (s: DocumentStore): number => s.doc.scene.verticalExaggeration;
const VE = ['scene', 'verticalExaggeration'];

describe('undo and redo', () => {
  afterEach(() => vi.useRealTimers());

  it('takes back a person’s change and puts it back again', () => {
    const s = new DocumentStore();
    const start = ve(s);
    s.set(VE, 40, 'ui');
    expect(s.canUndo).toBe(true);
    expect(s.undo()).toBe(true);
    expect(ve(s)).toBe(start);
    expect(s.canRedo).toBe(true);
    expect(s.redo()).toBe(true);
    expect(ve(s)).toBe(40);
    expect(s.undo()).toBe(true);
    expect(s.undo()).toBe(false);
  });

  it('leaves out the engine, loads, the camera and the selection', () => {
    const s = new DocumentStore({ ...emptyDocument(), layers: { a: defaultLayerSettings('surface') } });
    s.set(VE, 40, 'engine');
    s.set(['camera'], { position: [0, 0, 10], focalPoint: [0, 0, 0], viewUp: [0, 1, 0], viewAngle: 30, parallel: false, parallelScale: 1 }, 'ui');
    s.set(['camera', 'viewAngle'], 40, 'ui');
    s.set(['selectedLayers'], ['a'], 'ui');
    expect(s.doc.selectedLayers).toEqual(['a']);
    expect(s.canUndo).toBe(false);
  });

  it('makes quick changes to the same keys one step, and slow ones two', () => {
    vi.useFakeTimers();
    const s = new DocumentStore();
    const start = ve(s);
    s.set(VE, 10, 'ui');
    vi.advanceTimersByTime(100);
    s.set(VE, 20, 'ui');
    s.set(VE, 30, 'ui');
    s.undo();
    expect(ve(s)).toBe(start);
    s.redo();
    expect(ve(s)).toBe(30);
    vi.advanceTimersByTime(5000);
    s.set(VE, 50, 'ui');
    s.undo();
    expect(ve(s)).toBe(30);
  });

  it('makes a group one labelled step, whatever it touches', () => {
    const s = new DocumentStore();
    const before = structuredClone(s.doc);
    const end = s.beginGroup('assistant', 'Assistant: make it tall');
    s.set(VE, 40, 'assistant');
    s.set(['scene', 'surfacesShareScale'], !s.doc.scene.surfacesShareScale, 'assistant');
    s.apply([{ path: ['scripts', 'q1'], value: { label: 'Query 1', language: 'sql', text: 'SELECT 1' } }], 'assistant');
    end();
    expect(s.lastStep?.label).toBe('Assistant: make it tall');
    s.undo();
    expect(s.doc).toEqual(before);
    expect('q1' in s.doc.scripts).toBe(false);
    s.redo();
    expect(ve(s)).toBe(40);
    expect(s.doc.scripts.q1?.text).toBe('SELECT 1');
  });

  it('applies undo with its own origin, which is never recorded', () => {
    const s = new DocumentStore();
    const seen: string[] = [];
    s.subscribe((_d, _p, _c, origin) => seen.push(origin));
    s.set(VE, 40, 'ui');
    s.undo();
    expect(seen).toEqual(['ui', HISTORY]);
    expect(s.canUndo).toBe(false);
  });

  it('forgets what was undone once something new is done', () => {
    const s = new DocumentStore();
    s.set(VE, 40, 'ui');
    s.undo();
    s.set(VE, 60, 'ui');
    expect(s.canRedo).toBe(false);
  });

  it('starts again when a new document replaces it', () => {
    const s = new DocumentStore();
    s.set(VE, 40, 'ui');
    s.replace(emptyDocument(), 'load');
    expect(s.canUndo).toBe(false);
  });

  it('drops a step the document can no longer take', () => {
    const s = new DocumentStore();
    s.apply([{ path: ['scripts', 'q1'], value: { label: 'Query 1', language: 'sql', text: 'SELECT 1' } }], 'ui');
    s.apply([{ path: ['scripts', 'q1', 'text'], value: 'SELECT 2' }], 'ui');
    // The engine removes what the step changed.
    s.apply([{ path: ['scripts'], value: {} }], 'engine');
    expect(s.undo()).toBe(false);
    expect(s.doc.scripts).toEqual({});
  });
});
