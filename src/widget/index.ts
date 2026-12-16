import { createApp, h, shallowRef } from 'vue';
import ZmapScene from '../components/ZmapScene.vue';
import { datasetFilesFromMap, droppedFetch, DROPPED_BASE_URL, type DataSource } from '../data/droppedFiles';
import { resolveDatasetLayout } from '../data/resolveDataset';
import { DocumentStore } from '../model/store';
import type { ViewerDocument } from '../model/document';
import { demSource } from '../remote/dem/source';
import type { RemoteSource } from '../remote/types';
import type { EngineStatus } from '../scene/engine';
import { bindStore, type WidgetModel } from './protocol';

/**
 * The 3DEP layer decodes in a web worker loaded from a URL next to the module, which a notebook
 * widget (loaded from a blob: URL) does not have; it is left out here.
 */
const SOURCES = [demSource] as RemoteSource<object>[];

interface RenderContext {
  model: WidgetModel & { get(name: 'height' | 'panel'): unknown };
  el: HTMLElement;
}

function render({ model, el }: RenderContext): () => void {
  const root = document.createElement('div');
  root.className = 'zmap-widget';
  root.style.position = 'relative';
  root.style.height = `${Number(model.get('height')) || 600}px`;
  el.appendChild(root);

  const store = new DocumentStore();
  const source = shallowRef<DataSource | null>(null);
  const initialView = shallowRef<ViewerDocument | undefined>(undefined);
  const loadError = shallowRef('');
  /** Each set of files (a reload, as after `add_grid`) mounts a new scene. */
  const generation = shallowRef(0);
  let lastStatus = '';

  const onStatus = (s: EngineStatus) => {
    const summary = { type: 'status' as const, phase: s.phase, error: s.error, ignoredIds: s.ignoredIds };
    const key = JSON.stringify(summary);
    if (key === lastStatus) return;
    lastStatus = key;
    model.send(summary);
  };

  const unbind = bindStore(store, model, {
    remote: SOURCES.map((s) => ({ id: s.id, defaultSettings: s.defaultSettings })),
    onFiles(files, view) {
      resolveDatasetLayout(datasetFilesFromMap(files, 'dataset'))
        .then(({ layout, skipped }) => {
          initialView.value = view;
          source.value = { baseUrl: DROPPED_BASE_URL, fetch: droppedFetch(files, layout), skipped };
          loadError.value = '';
          generation.value++;
        })
        .catch((err: unknown) => {
          loadError.value = err instanceof Error ? err.message : String(err);
          model.send({ type: 'status', phase: 'error', error: loadError.value, ignoredIds: [] });
        });
    },
  });

  const app = createApp({
    setup() {
      return () => {
        if (loadError.value) return h('div', { class: 'zmap-widget-error' }, `Could not load the dataset: ${loadError.value}`);
        if (!source.value) return h('div', { class: 'zmap-widget-waiting' }, 'Waiting for the dataset…');
        return h(ZmapScene, {
          key: generation.value,
          source: source.value,
          initialView: initialView.value,
          store,
          panel: model.get('panel') !== false,
          share: false,
          embedded: true,
          sources: SOURCES,
          onStatus,
        });
      };
    },
  });
  app.mount(root);

  return () => {
    unbind();
    app.unmount();
    root.remove();
  };
}

export default { render };
