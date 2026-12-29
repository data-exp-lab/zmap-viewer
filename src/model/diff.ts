import type { ViewerDocument } from './document';

/** What differs between two documents, by the part of the scene each value drives. */
export interface DocumentDiff {
  verticalExaggeration: boolean;
  colorMode: boolean;
  colormap: boolean;
  surfacesShareScale: boolean;
  scaleBar: boolean;
  measurement: boolean;
  /**
   * By layer id: the settings that differ. A layer in only one of the documents lists all its
   * keys, `kind` included.
   */
  layers: Record<string, string[]>;
  /** By remote id: the top-level fields that differ, and the keys of `settings` that differ. */
  remote: Record<string, { fields: string[]; settings: string[] }>;
  camera: boolean;
  selectedLayers: boolean;
  logs: boolean;
  /** Ids of kept fetches added, removed or changed. */
  fetched: string[];
  scripts: boolean;
  /** Ids of modifiers added, removed or changed. */
  modifiers: string[];
}

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

function changedKeys<T extends object>(a: T | undefined, b: T | undefined): string[] {
  if (a === b) return [];
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  return [...keys].filter((k) => !same((a as Record<string, unknown> | undefined)?.[k], (b as Record<string, unknown> | undefined)?.[k]));
}

export function diffDocuments(prev: ViewerDocument, next: ViewerDocument): DocumentDiff {
  const layers: DocumentDiff['layers'] = {};
  for (const id of changedKeys(prev.layers, next.layers)) layers[id] = changedKeys(prev.layers[id], next.layers[id]);
  const remote: DocumentDiff['remote'] = {};
  for (const id of changedKeys(prev.remote, next.remote)) {
    const a = prev.remote[id];
    const b = next.remote[id];
    remote[id] = {
      fields: changedKeys(a, b).filter((k) => k !== 'settings'),
      settings: changedKeys(a?.settings, b?.settings),
    };
  }
  return {
    verticalExaggeration: prev.scene.verticalExaggeration !== next.scene.verticalExaggeration,
    colorMode: prev.scene.colorMode !== next.scene.colorMode,
    colormap: prev.scene.colormap !== next.scene.colormap,
    surfacesShareScale: prev.scene.surfacesShareScale !== next.scene.surfacesShareScale,
    scaleBar: !same(prev.scene.scaleBar, next.scene.scaleBar),
    measurement: !same(prev.measurement, next.measurement),
    layers,
    remote,
    camera: !same(prev.camera, next.camera),
    selectedLayers: !same(prev.selectedLayers, next.selectedLayers),
    logs: !same(prev.logs, next.logs),
    fetched: changedKeys(prev.fetched, next.fetched),
    scripts: !same(prev.scripts, next.scripts),
    modifiers: changedKeys(prev.modifiers, next.modifiers),
  };
}

/** A diff that marks everything in `doc`, for applying a document from scratch. */
export function everything(doc: ViewerDocument): DocumentDiff {
  const layers: DocumentDiff['layers'] = {};
  for (const [id, l] of Object.entries(doc.layers)) layers[id] = Object.keys(l);
  const remote: DocumentDiff['remote'] = {};
  for (const [id, r] of Object.entries(doc.remote)) remote[id] = { fields: ['outline'], settings: Object.keys(r.settings) };
  return {
    verticalExaggeration: true,
    colorMode: true,
    colormap: true,
    surfacesShareScale: true,
    scaleBar: true,
    measurement: true,
    layers,
    remote,
    camera: true,
    selectedLayers: true,
    logs: true,
    fetched: Object.keys(doc.fetched),
    scripts: true,
    modifiers: Object.keys(doc.modifiers),
  };
}
