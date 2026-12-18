import { createApp, h, shallowRef } from 'vue';
import ZmapScene from '../components/ZmapScene.vue';
import { datasetFilesFromMap, droppedFetch, DROPPED_BASE_URL, type DataSource } from '../data/droppedFiles';
import { resolveDatasetLayout } from '../data/resolveDataset';
import { DocumentStore } from '../model/store';
import type { ViewerDocument } from '../model/document';
import { demSource } from '../remote/dem/source';
import type { RemoteSource } from '@data-exp-lab/remote';
import type { LayerData } from '@data-exp-lab/layers';
import type { LayerInfo } from '../data/layerData';
import type { EngineStatus, SceneEngine } from '../scene/engine';
import { wireLayer } from './layers';
import { isThemeChoice, type ThemeChoice } from '../theme';
import { bindStore, KERNEL, type LayerAccess, type WidgetModel } from './protocol';

/**
 * The 3DEP layer decodes in a web worker loaded from a URL next to the module, which a notebook
 * widget (loaded from a blob: URL) does not have; it is left out here.
 */
const SOURCES = [demSource] as RemoteSource<object>[];

interface RenderContext {
  model: WidgetModel & { get(name: 'height' | 'panel' | 'theme'): unknown };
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
  const readTheme = (): ThemeChoice => {
    const t = model.get('theme');
    return isThemeChoice(t) ? t : 'auto';
  };
  const themeChoice = shallowRef(readTheme());
  const onTheme = () => (themeChoice.value = readTheme());
  // anywidget's model also emits trait changes, which WidgetModel leaves out.
  const traits = model as unknown as { on(e: string, h: () => void): void; off(e: string, h: () => void): void };
  traits.on('change:theme', onTheme);
  /** The scene, once it has loaded its dataset; layers can be put only then. */
  let engine: SceneEngine | null = null;
  let mounting: SceneEngine | null = null;
  /** Layers Python put since the files came, in order; each new scene gets them too. */
  const overlay = new Map<string, { info: Omit<LayerInfo, 'origin'>; data: LayerData }>();
  const layers: LayerAccess = {
    get(id) {
      const data = engine?.layerData(id);
      const info = engine?.status.layers.find((l) => l.id === id);
      return data && info ? wireLayer(info, data) : null;
    },
    put(info, data) {
      engine?.putLayer(info, data);
      overlay.delete(info.id);
      overlay.set(info.id, { info, data });
    },
    remove(id) {
      if (!overlay.delete(id)) throw new Error(`no layer ${id} put from Python`);
      engine?.removeLayer(id);
    },
    openView(view) {
      if (!engine) throw new Error('the viewer has not loaded its dataset yet');
      engine.openView(view, KERNEL);
    },
  };
  const onEngine = (e: SceneEngine) => {
    mounting = e;
    engine = null;
  };
  let lastStatus = '';

  const onStatus = (s: EngineStatus) => {
    if (s.phase === 'ready' && mounting && engine !== mounting) {
      engine = mounting;
      for (const { info, data } of overlay.values()) {
        try {
          engine.putLayer(info, data);
        } catch (err) {
          console.error(err);
        }
      }
    }
    const summary = { type: 'status' as const, phase: s.phase, error: s.error, ignoredIds: s.ignoredIds };
    const key = JSON.stringify(summary);
    if (key === lastStatus) return;
    lastStatus = key;
    model.send(summary);
  };

  const unbind = bindStore(store, model, {
    layers,
    onFiles(files, view) {
      overlay.clear();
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
          themeChoice: themeChoice.value,
          sources: SOURCES,
          onStatus,
          onEngine,
        });
      };
    },
  });
  app.mount(root);

  return () => {
    traits.off('change:theme', onTheme);
    unbind();
    app.unmount();
    root.remove();
  };
}

export default { render };
