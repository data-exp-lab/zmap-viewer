import type { LineSettings, RemoteSettings, ViewerDocument } from './document';

/** What differs between two documents, by the part of the scene each value drives. */
export interface DocumentDiff {
  verticalExaggeration: boolean;
  colorMode: boolean;
  colormap: boolean;
  surfacesShareScale: boolean;
  /** Ids whose visibility or opacity differ, including ids only in one document. */
  surfaces: string[];
  lines: ('state' | 'county')[];
  /** Which of each line kind's values differ. */
  lineFields: Partial<Record<'state' | 'county', (keyof LineSettings)[]>>;
  drapeTarget: boolean;
  /** By remote id: the top-level fields that differ, and the keys of `settings` that differ. */
  remote: Record<string, { fields: (keyof RemoteSettings)[]; settings: string[] }>;
  camera: boolean;
}

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

function changedKeys<T extends object>(a: T | undefined, b: T | undefined): string[] {
  if (a === b) return [];
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  return [...keys].filter((k) => !same((a as Record<string, unknown> | undefined)?.[k], (b as Record<string, unknown> | undefined)?.[k]));
}

export function diffDocuments(prev: ViewerDocument, next: ViewerDocument): DocumentDiff {
  const lineFields: DocumentDiff['lineFields'] = {};
  for (const kind of ['state', 'county'] as const) {
    const fields = changedKeys(prev.boundaries[kind], next.boundaries[kind]) as (keyof LineSettings)[];
    if (fields.length) lineFields[kind] = fields;
  }
  const remote: DocumentDiff['remote'] = {};
  for (const id of changedKeys(prev.remote, next.remote)) {
    const a = prev.remote[id];
    const b = next.remote[id];
    remote[id] = {
      fields: changedKeys(a, b).filter((k) => k !== 'settings') as (keyof RemoteSettings)[],
      settings: changedKeys(a?.settings, b?.settings),
    };
  }
  return {
    verticalExaggeration: prev.scene.verticalExaggeration !== next.scene.verticalExaggeration,
    colorMode: prev.scene.colorMode !== next.scene.colorMode,
    colormap: prev.scene.colormap !== next.scene.colormap,
    surfacesShareScale: prev.scene.surfacesShareScale !== next.scene.surfacesShareScale,
    surfaces: changedKeys(prev.surfaces, next.surfaces),
    lines: Object.keys(lineFields) as ('state' | 'county')[],
    lineFields,
    drapeTarget: prev.boundaries.drapeTarget !== next.boundaries.drapeTarget,
    remote,
    camera: !same(prev.camera, next.camera),
  };
}

/** A diff that marks everything in `doc`, for applying a document from scratch. */
export function everything(doc: ViewerDocument): DocumentDiff {
  const remote: DocumentDiff['remote'] = {};
  for (const [id, r] of Object.entries(doc.remote)) {
    remote[id] = {
      fields: ['visible', 'outline', 'pointSize', 'opacity', 'colormap'],
      settings: Object.keys(r.settings),
    };
  }
  return {
    verticalExaggeration: true,
    colorMode: true,
    colormap: true,
    surfacesShareScale: true,
    surfaces: Object.keys(doc.surfaces),
    lines: ['state', 'county'],
    lineFields: { state: ['visible', 'color', 'width'], county: ['visible', 'color', 'width'] },
    drapeTarget: true,
    remote,
    camera: true,
  };
}
