import { createApp, h, shallowRef } from 'vue';
import ZmapScene from '../components/ZmapScene.vue';
import { datasetFilesFromMap, droppedFetch, DROPPED_BASE_URL, type DataSource } from '../data/droppedFiles';
import { resolveDatasetLayout } from '../data/resolveDataset';
import { DocumentStore } from '../model/store';
import type { ViewerDocument } from '../model/document';
import { demSource } from '../remote/dem/source';
import type { RemoteSource } from '../remote/types';
import type { Surface } from '../data/dataset';
import type { EngineStatus, SceneEngine } from '../scene/engine';
import { pointsData, surfaceData } from './layers';
import { isThemeChoice, type ThemeChoice } from '../theme';
import { bindStore, type LayerAccess, type WidgetModel } from './protocol';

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
  let engine: SceneEngine | null = null;
  /** Surfaces Python put or removed since the files came; each new scene gets them too. */
  const overlay = new Map<string, Surface | null>();
  const applyOverlay = (e: SceneEngine, id: string, s: Surface | null) => (s ? e.putSurface(s) : e.removeSurface(id));
  const layers: LayerAccess = {
    get(id) {
      const found = engine?.layerData(id);
      if (!found) return null;
      return 'surface' in found
        ? surfaceData(found.surface)
        : pointsData(id, found.label, found.attribution, found.points);
    },
    put(s) {
      overlay.set(s.id, s);
      if (engine) applyOverlay(engine, s.id, s);
    },
    remove(id) {
      overlay.set(id, null);
      if (engine) applyOverlay(engine, id, null);
    },
  };
  const onEngine = (e: SceneEngine) => {
    engine = e;
    for (const [id, s] of overlay) {
      try {
        applyOverlay(e, id, s);
      } catch (err) {
        console.error(err);
      }
    }
  };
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
