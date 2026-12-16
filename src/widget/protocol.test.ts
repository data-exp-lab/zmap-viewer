import { describe, expect, it, vi } from 'vitest';
import { documentFor } from '../model/document';
import { DocumentStore } from '../model/store';
import { bindStore, KERNEL, PROTOCOL_VERSION, type ToKernel, type WidgetModel } from './protocol';

function fakeModel() {
  const sent: ToKernel[] = [];
  let handler: ((msg: unknown, buffers: DataView[]) => void) | null = null;
  const model: WidgetModel = {
    send: (m) => sent.push(m),
    on: (_e, h) => (handler = h),
    off: () => (handler = null),
  };
  return { model, sent, receive: (msg: unknown, buffers: DataView[] = []) => handler?.(msg, buffers), attached: () => handler !== null };
}

const target = { surfaceIds: ['a', 'b'], remote: [{ id: 'dem', defaultSettings: { resolution: 1 } }] };

function setup() {
  const store = new DocumentStore();
  const m = fakeModel();
  const onFiles = vi.fn();
  const unbind = bindStore(store, m.model, { remote: target.remote, onFiles });
  const load = () => store.replace(documentFor(target).doc, 'load');
  return { store, ...m, onFiles, unbind, load };
}

describe('bindStore', () => {
  it('announces itself, and hands the dataset files over', () => {
    const s = setup();
    expect(s.sent[0]).toEqual({ type: 'ready', protocol: PROTOCOL_VERSION });
    const bytes = new TextEncoder().encode('hello');
    s.receive({ type: 'files', names: ['layout.json', 'x.prj'], view: null }, [new DataView(bytes.buffer), new DataView(bytes.buffer)]);
    const [files, view] = s.onFiles.mock.calls[0];
    expect([...files.keys()]).toEqual(['layout.json', 'x.prj']);
    expect(view).toBeUndefined();
  });

  it('sends the loaded document whole, then changes made here', () => {
    const s = setup();
    s.load();
    expect(s.sent.at(-1)).toEqual({ type: 'snapshot', doc: s.store.doc });
    s.store.set(['surfaces', 'a', 'opacity'], 0.5, 'ui');
    expect(s.sent.at(-1)).toEqual({ type: 'changes', changes: [{ path: ['surfaces', 'a', 'opacity'], value: 0.5 }] });
  });

  it('applies changes from Python without echoing them', () => {
    const s = setup();
    s.load();
    const before = s.sent.length;
    s.receive({ type: 'changes', changes: [{ path: ['scene', 'verticalExaggeration'], value: 40 }] });
    expect(s.store.doc.scene.verticalExaggeration).toBe(40);
    expect(s.sent.length).toBe(before);
  });

  it('fits a view from Python to the dataset and sends the result back whole', () => {
    const s = setup();
    s.load();
    const view = documentFor({ surfaceIds: ['a', 'gone'], remote: [] }).doc;
    view.surfaces.a.visible = false;
    s.receive({ type: 'view', doc: view });
    expect(Object.keys(s.store.doc.surfaces)).toEqual(['a', 'b']);
    expect(s.store.doc.surfaces.a.visible).toBe(false);
    expect(s.sent.at(-1)).toEqual({ type: 'snapshot', doc: s.store.doc });
  });

  it('reports invalid messages and resends its document so Python can catch up', () => {
    const s = setup();
    s.load();
    s.receive({ type: 'changes', changes: [{ path: ['scene', 'verticalExaggeration'], value: 1e9 }] });
    expect(s.sent.at(-2)).toMatchObject({ type: 'error' });
    expect(s.sent.at(-1)).toEqual({ type: 'snapshot', doc: s.store.doc });
    expect(s.store.doc.scene.verticalExaggeration).toBe(25);
    s.receive({ type: 'view', doc: { v: 1 } });
    expect(s.sent.at(-2)).toMatchObject({ type: 'error' });
  });

  it('refuses changes before the dataset has loaded', () => {
    const s = setup();
    s.receive({ type: 'changes', changes: [{ path: ['scene', 'verticalExaggeration'], value: 40 }] });
    expect(s.sent.at(-1)).toMatchObject({ type: 'error', message: expect.stringMatching(/not loaded/) });
  });

  it('ignores messages that are not objects, and detaches', () => {
    const s = setup();
    s.receive('nonsense');
    s.receive(null);
    expect(s.sent).toHaveLength(1);
    s.unbind();
    expect(s.attached()).toBe(false);
    s.store.replace(documentFor(target).doc, KERNEL);
    expect(s.sent).toHaveLength(1);
  });
});
