import { documentFor, DocumentError, validateDocument, type Change, type ViewerDocument } from '../model/document';
import type { DocumentStore } from '../model/store';

/** Bumped when messages change incompatibly; the Python side checks it. */
export const PROTOCOL_VERSION = 1;

/** Origin of changes that came from Python: they are not sent back. */
export const KERNEL = 'kernel';

/** Messages to Python. */
export type ToKernel =
  | { type: 'ready'; protocol: number }
  | { type: 'snapshot'; doc: ViewerDocument }
  | { type: 'changes'; changes: Change[] }
  | { type: 'status'; phase: string; error: string; ignoredIds: string[] }
  | { type: 'error'; message: string };

/** Messages from Python. */
export type FromKernel =
  | { type: 'files'; names: string[]; view: ViewerDocument | null }
  | { type: 'changes'; changes: Change[] }
  | { type: 'view'; doc: ViewerDocument };

/** The part of anywidget's model this needs. */
export interface WidgetModel {
  send(content: ToKernel, callbacks?: unknown, buffers?: ArrayBuffer[]): void;
  on(event: 'msg:custom', handler: (msg: unknown, buffers: DataView[]) => void): void;
  off(event: 'msg:custom', handler?: (msg: unknown, buffers: DataView[]) => void): void;
}

export interface BindingOptions {
  /** Remote source ids with their defaults, for fitting a view from Python to the dataset. */
  remote: { id: string; defaultSettings: object }[];
  /** Called once with the dataset files and the view to start from. */
  onFiles(files: Map<string, File>, view: ViewerDocument | undefined): void;
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;

/**
 * Connects a store to the Python widget. Changes made here (in the panel or by moving the camera)
 * go to Python; changes from Python are applied with the {@link KERNEL} origin and not echoed. A
 * replaced document is always sent whole, so Python's copy matches after a load or an opened view.
 */
export function bindStore(store: DocumentStore, model: WidgetModel, opts: BindingOptions): () => void {
  let loaded = false;
  const unsubscribe = store.subscribe((doc, _prev, changes, origin) => {
    if (changes.some((c) => c.path.length === 0)) {
      loaded = true;
      model.send({ type: 'snapshot', doc });
    } else if (origin !== KERNEL) {
      model.send({ type: 'changes', changes });
    }
  });

  const fail = (err: unknown) => {
    model.send({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    // Python's copy may now differ: send ours so it can catch up.
    if (loaded) model.send({ type: 'snapshot', doc: store.doc });
  };

  const handler = (msg: unknown, buffers: DataView[]) => {
    if (!isObject(msg)) return;
    try {
      if (msg.type === 'files' && Array.isArray(msg.names)) {
        const files = new Map<string, File>();
        msg.names.forEach((name, i) => {
          if (typeof name === 'string' && buffers[i]) files.set(name, new File([buffers[i] as DataView<ArrayBuffer>], name));
        });
        opts.onFiles(files, msg.view ? validateDocument(msg.view) : undefined);
      } else if (msg.type === 'changes' && Array.isArray(msg.changes)) {
        if (!loaded) throw new DocumentError('the viewer has not loaded its dataset yet');
        store.apply(msg.changes as Change[], KERNEL);
      } else if (msg.type === 'view') {
        if (!loaded) throw new DocumentError('the viewer has not loaded its dataset yet');
        const { doc } = documentFor(
          { surfaceIds: Object.keys(store.doc.surfaces), remote: opts.remote },
          validateDocument(msg.doc),
        );
        store.replace(doc, KERNEL);
      }
    } catch (err) {
      fail(err);
    }
  };
  model.on('msg:custom', handler);
  model.send({ type: 'ready', protocol: PROTOCOL_VERSION });

  return () => {
    unsubscribe();
    model.off('msg:custom', handler);
  };
}
