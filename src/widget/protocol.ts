import { DocumentError, upgradeDocument, validateDocument, type Change, type ViewerDocument } from '../model/document';
import type { DocumentStore } from '../model/store';
import type { LayerData } from '@data-exp-lab/layers';
import type { LayerInfo } from '../data/layerData';
import { layerFromMessage, layerParts, type WireLayer } from './layers';

/** Bumped when messages change incompatibly; the Python side checks it. */
export const PROTOCOL_VERSION = 3;

/** Origin of changes that came from Python: they are not sent back. */
export const KERNEL = 'kernel';

/** Messages to Python. */
export type ToKernel =
  | { type: 'ready'; protocol: number }
  | { type: 'snapshot'; doc: ViewerDocument }
  | { type: 'changes'; changes: Change[] }
  | { type: 'status'; phase: string; error: string; ignoredIds: string[] }
  | { type: 'error'; message: string }
  /** One part of a layer Python asked for (with a buffer), or why it is not available. */
  | { type: 'layer'; request: number; view: string; error: string }
  | ({ type: 'layer'; request: number; view: string; part: number; parts: number; dtype: 'float32' | 'float64' } & Record<string, unknown>);

/** Messages from Python. */
export type FromKernel =
  | { type: 'files'; names: string[]; view: ViewerDocument | null }
  | { type: 'changes'; changes: Change[] }
  | { type: 'view'; doc: ViewerDocument }
  | { type: 'get'; request: number; id: string }
  /** A surface, points or lines, with their arrays as buffers; see docs/widget-protocol.md. */
  | ({ type: 'putLayer'; layer: { id: string; label: string; kind: string; color?: string } } & Record<string, unknown>)
  | { type: 'removeLayer'; id: string };

/** The scene's layers, for Python. */
export interface LayerAccess {
  /** A layer's data as sent to Python; null when there is none (yet), or for a kind not sent. */
  get(id: string): WireLayer | null;
  /** Adds or replaces a layer put from Python. */
  put(info: Omit<LayerInfo, 'origin'>, data: LayerData): void;
  /** Removes a layer put from Python. */
  remove(id: string): void;
  /** Fits a view to the layers there are and applies it. */
  openView(view: ViewerDocument): void;
}

/** The part of anywidget's model this needs. */
export interface WidgetModel {
  send(content: ToKernel, callbacks?: unknown, buffers?: ArrayBuffer[]): void;
  on(event: 'msg:custom', handler: (msg: unknown, buffers: DataView[]) => void): void;
  off(event: 'msg:custom', handler?: (msg: unknown, buffers: DataView[]) => void): void;
}

export interface BindingOptions {
  /** Called once with the dataset files and the view to start from. */
  onFiles(files: Map<string, File>, view: ViewerDocument | undefined): void;
  layers?: LayerAccess;
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;

/**
 * Connects a store to the Python widget. Changes made here (in the panel or by moving the camera)
 * go to Python; changes from Python are applied with the {@link KERNEL} origin and not echoed. A
 * replaced document is always sent whole, so Python's copy matches after a load or an opened view.
 */
export function bindStore(store: DocumentStore, model: WidgetModel, opts: BindingOptions): () => void {
  let loaded = false;
  // A widget shown in two cells answers a request from each; Python keeps one view's parts together.
  const viewId = Math.random().toString(36).slice(2, 12);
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
        opts.onFiles(files, msg.view ? validateDocument(upgradeDocument(msg.view)) : undefined);
      } else if (msg.type === 'changes' && Array.isArray(msg.changes)) {
        if (!loaded) throw new DocumentError('the viewer has not loaded its dataset yet');
        store.apply(msg.changes as Change[], KERNEL);
      } else if (msg.type === 'get' && Number.isInteger(msg.request)) {
        const request = msg.request as number;
        let data: WireLayer | null = null;
        let error = '';
        try {
          data = typeof msg.id === 'string' ? (opts.layers?.get(msg.id) ?? null) : null;
          if (!data) error = `no layer ${JSON.stringify(msg.id)} with data in the view`;
        } catch (err) {
          error = err instanceof Error ? err.message : String(err);
        }
        if (!data) model.send({ type: 'layer', request, view: viewId, error });
        else for (const { meta, buffer } of layerParts(request, data)) model.send({ ...meta, view: viewId } as ToKernel, undefined, [buffer]);
      } else if (msg.type === 'putLayer') {
        if (!opts.layers) throw new Error('this view cannot change its layers');
        const { info, data } = layerFromMessage(msg, buffers);
        opts.layers.put(info, data);
      } else if (msg.type === 'removeLayer' && typeof msg.id === 'string') {
        if (!opts.layers) throw new Error('this view cannot change its layers');
        opts.layers.remove(msg.id);
      } else if (msg.type === 'view') {
        if (!loaded || !opts.layers) throw new DocumentError('the viewer has not loaded its dataset yet');
        opts.layers.openView(validateDocument(upgradeDocument(msg.doc)));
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
