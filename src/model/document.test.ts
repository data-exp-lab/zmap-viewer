import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020';
import { describe, expect, it, vi } from 'vitest';
import { COLORMAPS } from '@data-exp-lab/layers';
import { diffDocuments } from './diff';
import { COUNTY_LINES, defaultLayerSettings, documentFor, emptyDocument, STATE_LINES, upgradeDocument, validateDocument, type ViewerDocument } from './document';
import { DocumentStore } from './store';
import { MAX_VIEW_BYTES, parseView, parseViewHash, readViewFile, serializeView, viewHash, ViewTooLargeError } from './viewFile';

const schema = JSON.parse(readFileSync('schemas/viewer-document.schema.json', 'utf8'));
const validateSchema = new Ajv2020({ strict: true, allowUnionTypes: true }).compile(schema);

const target = {
  layers: [
    { id: 'a', kind: 'surface' as const },
    { id: 'b', kind: 'surface' as const },
    { id: STATE_LINES, kind: 'lines' as const, defaults: { visible: false, color: '#0d0d0d', width: 3 } },
    { id: 'dem', kind: 'points' as const },
    { id: 'photo', kind: 'image' as const, defaults: { visible: false } },
  ],
  remote: [{ id: 'dem', defaultSettings: { resolution: 1, budget: 1_000_000 } }],
};
const base = (): ViewerDocument => documentFor(target).doc;
const camera = { position: [2, -2, 1], focalPoint: [0, 0, 0], viewUp: [0, 0, 1], viewAngle: 30, parallel: false, parallelScale: 1 };

const mutate = (f: (d: Record<string, any>) => void): unknown => {
  const d = structuredClone(base()) as Record<string, any>;
  f(d);
  return d;
};

/** The document with one hole layer, `f` applied to its settings. */
const withHole = (f: (h: Record<string, any>) => void): unknown =>
  mutate((d) => {
    d.layers['holes:A-1'] = defaultLayerSettings('hole');
    f(d.layers['holes:A-1']);
  });

/** The document with one mesh layer, `f` applied to its settings. */
const withMesh = (f: (m: Record<string, any>) => void): unknown =>
  mutate((d) => {
    d.layers.faults = defaultLayerSettings('mesh');
    f(d.layers.faults);
  });

const cases: [string, unknown, boolean][] = [
  ['empty', emptyDocument(), true],
  ['for a dataset', base(), true],
  ['with camera', mutate((d) => (d.camera = camera)), true],
  ['drape on a surface', mutate((d) => (d.layers[STATE_LINES].drapeTarget = 'a')), true],
  ['wrong version', mutate((d) => (d.v = 1)), false],
  ['unknown layer kind', mutate((d) => (d.layers.a.kind = 'volume')), false],
  ['image draped on a surface', mutate((d) => (d.layers.photo.drapeTarget = 'b')), true],
  ['image with a line key', mutate((d) => (d.layers.photo.color = '#ffffff')), false],
  ['image flat below datum', mutate((d) => (d.layers.photo.elevation = -2500)), true],
  ['elevation not a number', mutate((d) => (d.layers[STATE_LINES].elevation = '100')), false],
  ['image with a colormap range', mutate((d) => Object.assign(d.layers.photo, { colormap: 'Viridis (matplotlib)', range: [-35, 22.5] })), true],
  ['image colormap unknown', mutate((d) => (d.layers.photo.colormap = 'jet')), false],
  ['image range of one number', mutate((d) => (d.layers.photo.range = [3])), false],
  ['image opacity over 1', mutate((d) => (d.layers.photo.opacity = 2)), false],
  ['surface with a points key', mutate((d) => (d.layers.a.pointSize = 2)), false],
  ['unknown key', mutate((d) => (d.extra = 1)), false],
  ['unknown scene key', mutate((d) => (d.scene.ve = 3)), false],
  ['VE out of range', mutate((d) => (d.scene.verticalExaggeration = 0)), false],
  ['bad color mode', mutate((d) => (d.scene.colorMode = 'rainbow')), false],
  ['bad colormap', mutate((d) => (d.scene.colormap = 'jet')), false],
  ['opacity over 1', mutate((d) => (d.layers.a.opacity = 1.5)), false],
  ['missing surface key', mutate((d) => delete d.layers.a.visible), false],
  ['bad line color', mutate((d) => (d.layers[STATE_LINES].color = 'black')), false],
  ['line width out of range', mutate((d) => (d.layers[STATE_LINES].width = 20)), false],
  ['point size out of range', mutate((d) => (d.layers.dem.pointSize = 0)), false],
  ['remote setting not a number', mutate((d) => (d.remote.dem.settings.budget = 'lots')), false],
  ['remote with a display key', mutate((d) => (d.remote.dem.visible = true)), false],
  ['with selected layers', mutate((d) => (d.selectedLayers = ['b', 'photo'])), true],
  ['selecting a layer twice', mutate((d) => (d.selectedLayers = ['a', 'a'])), false],
  ['selection not a list', mutate((d) => (d.selectedLayers = 'a')), false],
  ['hole showing a property on a set range', withHole((h) => Object.assign(h, { property: 'gamma', range: [0, 150], width: 6 })), true],
  ['hole collar from the DEM', withHole((h) => (h.collar = 'dem')), true],
  ['hole collar from a surface', withHole((h) => (h.collar = 'surface')), false],
  ['hole too wide', withHole((h) => (h.width = 40)), false],
  ['hole with an image key', withHole((h) => (h.opacity = 1)), false],
  ['mesh with its defaults', withMesh(() => {}), true],
  ['mesh by elevation over a range', withMesh((m) => Object.assign(m, { colorMode: 'elevation', range: [-2000, 500], opacity: 0.6 })), true],
  ['mesh by a property', withMesh((m) => Object.assign(m, { colorMode: 'property', property: 'UNIT', colormap: 'Viridis (matplotlib)' })), true],
  ['mesh with an unknown color mode', withMesh((m) => (m.colorMode = 'normal')), false],
  ['mesh with a bad color', withMesh((m) => (m.color = 'tan')), false],
  ['mesh opacity over 1', withMesh((m) => (m.opacity = 1.2)), false],
  ['mesh property not a string', withMesh((m) => (m.property = 3)), false],
  ['mesh range of one number', withMesh((m) => (m.range = [1])), false],
  ['mesh with a hole key', withMesh((m) => (m.width = 4)), false],
  ['mesh filtered by categories', withMesh((m) => (m.filter = [{ property: 'NAME', values: ['a', 'b'] }])), true],
  ['mesh filtered by ranges with open ends', withMesh((m) => (m.filter = [{ property: 'DIP', range: [null, 5] }, { property: 'AGE', range: [2, null] }])), true],
  ['mesh with an empty filter', withMesh((m) => (m.filter = [])), true],
  ['mesh with eight conditions', withMesh((m) => (m.filter = Array.from({ length: 8 }, () => ({ property: 'N', values: [] })))), true],
  ['mesh with nine conditions', withMesh((m) => (m.filter = Array.from({ length: 9 }, () => ({ property: 'N', values: [] })))), false],
  ['mesh filter not a list', withMesh((m) => (m.filter = { property: 'N', values: [] })), false],
  ['mesh condition with neither values nor range', withMesh((m) => (m.filter = [{ property: 'N' }])), false],
  ['mesh condition with both', withMesh((m) => (m.filter = [{ property: 'N', values: [], range: [1, 2] }])), false],
  ['mesh condition with a number value', withMesh((m) => (m.filter = [{ property: 'N', values: [1] }])), false],
  ['mesh condition with a text bound', withMesh((m) => (m.filter = [{ property: 'N', range: ['1', null] }])), false],
  ['mesh condition with one bound', withMesh((m) => (m.filter = [{ property: 'N', range: [1] }])), false],
  ['mesh condition without a property', withMesh((m) => (m.filter = [{ values: [] }])), false],
  ['mesh missing its filter', withMesh((m) => delete m.filter), false],
  ['mesh missing its color mode', withMesh((m) => delete m.colorMode), false],
  ['logs sorted by a top, flattened', mutate((d) => Object.assign(d.logs, { sortBy: 'top:unit=Shale', datum: 'flatten', flattenOn: 'unit=Shale' })), true],
  ['logs on elevations from the DEM', mutate((d) => Object.assign(d.logs, { datum: 'elevation', collar: 'dem', fill: 'unit', curve: 'gamma' })), true],
  ['logs with an unknown datum', mutate((d) => (d.logs.datum = 'sea level')), false],
  ['logs missing', mutate((d) => delete d.logs), false],
  ['bad camera', mutate((d) => (d.camera = { ...camera, position: [0, 0] })), false],
  ['camera with extra key', mutate((d) => (d.camera = { ...camera, roll: 1 })), false],
  ['camera far outside the domain', mutate((d) => (d.camera = { ...camera, position: [1e300, 0, 0] })), false],
  ['camera with no view angle', mutate((d) => (d.camera = { ...camera, viewAngle: 0 })), false],
  ['camera with negative parallel scale', mutate((d) => (d.camera = { ...camera, parallelScale: -1 })), false],
];

describe('document schema and validateDocument', () => {
  it.each(cases)('%s', (_name, doc, valid) => {
    expect(validateSchema(doc)).toBe(valid);
    if (valid) expect(() => validateDocument(doc)).not.toThrow();
    else expect(() => validateDocument(doc)).toThrow();
  });

  it('refuses a selection of a layer the document does not have', () => {
    expect(() => validateDocument(mutate((d) => (d.selectedLayers = ['gone'])))).toThrow('"gone" is not a layer');
    // The schema cannot say low < high.
    expect(() => validateDocument(mutate((d) => (d.layers.photo.range = [5, 5])))).toThrow('layers.photo.range');
  });

  it('starts meshes hidden, in one color', () => {
    expect(defaultLayerSettings('mesh')).toMatchObject({ visible: false, colorMode: 'color', property: null, range: null });
    expect(() => validateDocument(withMesh((m) => (m.range = [5, 5])))).toThrow('layers.faults.range');
  });

  it('upgrades meshes saved before they had a filter', () => {
    const old = withMesh((m) => delete m.filter);
    expect(validateDocument(upgradeDocument(old)).layers.faults).toMatchObject({ kind: 'mesh', filter: null });
    const set = withMesh((m) => (m.filter = [{ property: 'N', values: ['a'] }]));
    expect(upgradeDocument(set)).toMatchObject({ layers: { faults: { filter: [{ property: 'N', values: ['a'] }] } } });
  });

  it('lists the same colormaps as the viewer', () => {
    expect(schema.$defs.colormap.enum).toEqual([...COLORMAPS]);
  });
});

describe('documentFor', () => {
  it('fills defaults and keeps matching values from a saved view', () => {
    const saved = mutate((d) => {
      d.layers.a.opacity = 0.3;
      d.layers.gone = { kind: 'surface', visible: true, opacity: 1 };
      d.remote.dem.settings = { resolution: 4 };
      d.remote.other = d.remote.dem;
      d.layers[STATE_LINES].drapeTarget = 'gone';
      d.layers.photo.drapeTarget = 'dem';
    }) as ViewerDocument;
    const layers = [{ id: 'a', kind: 'surface' as const }, { id: 'c', kind: 'surface' as const }, ...target.layers.slice(2)];
    const { doc, ignored } = documentFor({ ...target, layers }, saved);
    expect(doc.layers.a).toEqual({ kind: 'surface', visible: true, opacity: 0.3 });
    expect(doc.layers.c).toEqual({ kind: 'surface', visible: true, opacity: 1 });
    expect(Object.keys(doc.layers).sort()).toEqual(['a', 'c', STATE_LINES, 'dem', 'photo'].sort());
    expect(doc.remote.dem.settings).toEqual({ resolution: 4, budget: 1_000_000 });
    expect(Object.keys(doc.remote)).toEqual(['dem']);
    expect(doc.layers[STATE_LINES]).toMatchObject({ drapeTarget: null, color: '#0d0d0d' });
    // A points layer is not something to drape on.
    expect(doc.layers.photo).toEqual({ kind: 'image', visible: false, opacity: 1, drapeTarget: null, elevation: null, colormap: 'Grayscale', range: null, height: null });
    expect(ignored.sort()).toEqual(['b', 'dem', 'gone', 'other']);
  });

  it("takes the source's defaults for a new layer and drops a saved layer of another kind", () => {
    expect(base().layers[STATE_LINES]).toMatchObject({ visible: false, width: 3 });
    expect(base().layers.dem).toMatchObject({ kind: 'points', visible: false, pointSize: 2 });
    const saved = mutate((d) => (d.layers.a = { kind: 'lines', visible: true, color: '#ffffff', width: 2, drapeTarget: null, elevation: null })) as ViewerDocument;
    const { doc, ignored } = documentFor(target, saved);
    expect(doc.layers.a).toEqual({ kind: 'surface', visible: true, opacity: 1 });
    expect(ignored).toEqual(['a']);
  });
});

describe('selected layers', () => {
  it('keeps the selected layers this viewer has', () => {
    const saved = { ...base(), selectedLayers: ['b', 'a'] };
    const layers = target.layers.filter((l) => l.id !== 'b');
    expect(documentFor({ ...target, layers }, saved)).toMatchObject({ doc: { selectedLayers: ['a'] }, ignored: ['b'] });
  });

  it('are left out of saved views and links', async () => {
    const doc = { ...base(), selectedLayers: ['a'] };
    expect(parseView(serializeView(doc)).selectedLayers).toEqual([]);
    expect((await parseViewHash(await viewHash(doc)))?.selectedLayers).toEqual([]);
  });

  it('change with the layers they name, in one step', () => {
    const store = new DocumentStore({ ...base(), selectedLayers: ['a', 'b'] });
    const { a: _a, ...layers } = store.doc.layers;
    expect(() => store.set(['layers'], layers, 'x')).toThrow('not a layer');
    store.apply([{ path: ['layers'], value: layers }, { path: ['selectedLayers'], value: ['b'] }], 'x');
    expect(store.doc.selectedLayers).toEqual(['b']);
  });
});

describe('upgradeDocument', () => {
  const v1 = {
    v: 1,
    scene: base().scene,
    surfaces: { a: { visible: false, opacity: 0.5 } },
    boundaries: {
      state: { visible: true, color: '#111111', width: 4 },
      county: { visible: false, color: '#eeeeee', width: 1 },
      drapeTarget: 'a',
    },
    remote: { dem: { visible: true, outline: true, pointSize: 3, opacity: 0.7, colormap: 'Grayscale', settings: { resolution: 2 } } },
    camera,
  };

  it('turns surfaces, boundary lines and remote layers into layers', () => {
    const doc = validateDocument(upgradeDocument(v1));
    expect(doc.v).toBe(2);
    expect(doc.layers.a).toEqual({ kind: 'surface', visible: false, opacity: 0.5 });
    expect(doc.layers[STATE_LINES]).toEqual({ kind: 'lines', visible: true, color: '#111111', width: 4, drapeTarget: 'a', elevation: null });
    expect(doc.layers[COUNTY_LINES]).toMatchObject({ visible: false, drapeTarget: 'a' });
    expect(doc.layers.dem).toEqual({ kind: 'points', visible: true, pointSize: 3, opacity: 0.7, colormap: 'Grayscale', colorBy: null, range: null });
    expect(doc.remote.dem).toEqual({ outline: true, settings: { resolution: 2 } });
    expect(doc.camera).toEqual(camera);
  });

  it('opens version 1 saved views and links', async () => {
    expect(parseView(JSON.stringify(v1)).layers.a.visible).toBe(false);
  });

  it('gives version 2 point layers saved before channels elevation coloring', () => {
    const old = { ...base(), layers: { dem: { kind: 'points', visible: true, pointSize: 2, opacity: 1, colormap: 'Grayscale' } } };
    expect(validateDocument(upgradeDocument(old)).layers.dem).toMatchObject({ colorBy: null, range: null });
    const bad = { ...base(), layers: { dem: { ...old.layers.dem, colorBy: 3, range: null } } };
    expect(() => validateDocument(upgradeDocument(bad))).toThrow('colorBy');
  });

  it('leaves other input for validation to judge', () => {
    expect(upgradeDocument(null)).toBeNull();
    expect(() => validateDocument(upgradeDocument({ v: 1, surfaces: 'x' }))).toThrow();
  });
});

describe('DocumentStore', () => {
  it('applies changes immutably and reports only effective ones', () => {
    const store = new DocumentStore(base());
    const listener = vi.fn();
    store.subscribe(listener);
    const before = store.doc;
    const effective = store.apply(
      [
        { path: ['layers', 'a', 'opacity'], value: 0.5 },
        { path: ['layers', 'b', 'opacity'], value: 1 },
      ],
      'ui',
    );
    expect(effective).toEqual([{ path: ['layers', 'a', 'opacity'], value: 0.5 }]);
    expect(store.doc.layers.a).toMatchObject({ opacity: 0.5 });
    expect(before.layers.a).toMatchObject({ opacity: 1 });
    expect(store.doc.layers.b).toBe(before.layers.b);
    expect(store.doc.remote).toBe(before.remote);
    expect(listener).toHaveBeenCalledWith(store.doc, before, effective, 'ui');
    store.apply([{ path: ['layers', 'a', 'opacity'], value: 0.5 }], 'ui');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('rejects an invalid change and keeps the document', () => {
    const store = new DocumentStore(base());
    const before = store.doc;
    expect(() => store.set(['scene', 'verticalExaggeration'], -1, 'ui')).toThrow(/verticalExaggeration/);
    expect(() => store.set(['nope', 'x'], 1, 'ui')).toThrow(/no such key/);
    expect(store.doc).toBe(before);
  });

  it('replaces the whole document', () => {
    const store = new DocumentStore();
    const listener = vi.fn();
    store.subscribe(listener);
    store.replace(base(), 'load');
    expect(Object.keys(store.doc.layers)).toEqual(['a', 'b', STATE_LINES, 'dem', 'photo']);
    expect(listener.mock.calls[0][3]).toBe('load');
  });
});

describe('diffDocuments', () => {
  it('names what changed', () => {
    const a = base();
    const store = new DocumentStore(a);
    store.apply(
      [
        { path: ['scene', 'verticalExaggeration'], value: 10 },
        { path: ['layers', 'b', 'visible'], value: false },
        { path: ['layers', STATE_LINES, 'width'], value: 2 },
        { path: ['remote', 'dem', 'settings', 'resolution'], value: 3 },
        { path: ['remote', 'dem', 'outline'], value: true },
        { path: ['camera'], value: camera },
      ],
      'ui',
    );
    const d = diffDocuments(a, store.doc);
    expect(d.verticalExaggeration).toBe(true);
    expect(d.colorMode).toBe(false);
    expect(d.layers).toEqual({ b: ['visible'], [STATE_LINES]: ['width'] });
    expect(d.remote).toEqual({ dem: { fields: ['outline'], settings: ['resolution'] } });
    expect(d.camera).toBe(true);
  });

  it('finds nothing between equal documents', () => {
    const d = diffDocuments(base(), base());
    expect(d.layers).toEqual({});
    expect(d.remote).toEqual({});
    expect(d.camera || d.verticalExaggeration).toBe(false);
  });

  it('lists every key of an added or removed layer', () => {
    const a = base();
    const b = { ...a, layers: { ...a.layers, extra: { kind: 'surface' as const, visible: true, opacity: 1 } } };
    expect(diffDocuments(a, b).layers).toEqual({ extra: ['kind', 'visible', 'opacity'] });
    expect(diffDocuments(b, a).layers).toEqual({ extra: ['kind', 'visible', 'opacity'] });
  });
});

describe('saved views', () => {
  const doc = { ...base(), camera } as ViewerDocument;

  it('round-trip through JSON text and a file', async () => {
    expect(parseView(serializeView(doc))).toEqual(doc);
    expect(await readViewFile(new Blob([serializeView(doc)]))).toEqual(doc);
  });

  it('round-trip through a compressed link', async () => {
    const hash = await viewHash(doc);
    expect(hash.startsWith('#view=')).toBe(true);
    expect(hash.length).toBeLessThan(serializeView(doc).length);
    expect(await parseViewHash(hash)).toEqual(doc);
  });

  it('reject views over the size limit', async () => {
    const big = 'x'.repeat(MAX_VIEW_BYTES + 1);
    expect(() => parseView(big)).toThrow(ViewTooLargeError);
    await expect(readViewFile(new Blob([big]))).rejects.toThrow(ViewTooLargeError);
    const huge = { ...doc, layers: Object.fromEntries(Array.from({ length: 40_000 }, (_, i) => [`s${i}`, { kind: 'surface' as const, visible: true, opacity: 1 }])) };
    expect(() => serializeView(huge)).toThrow(ViewTooLargeError);
  });

  it('stop expanding a link at the size limit', async () => {
    // Highly compressible: a short link that would expand to far more than the limit.
    const bomb = new TextEncoder().encode(' '.repeat(MAX_VIEW_BYTES * 5));
    const compressed = new Uint8Array(await new Response(new Blob([bomb]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    const hash = '#view=' + Buffer.from(compressed).toString('base64url');
    await expect(parseViewHash(hash)).rejects.toThrow(ViewTooLargeError);
  });

  it('reject damaged or invalid views', async () => {
    await expect(parseViewHash('#view=!!')).rejects.toThrow(/damaged/);
    await expect(parseViewHash('#view=AAAA')).rejects.toThrow();
    expect(() => parseView('{')).toThrow(/not JSON/);
    expect(() => parseView('{"v":2}')).toThrow(/missing/);
  });
});

describe('image heights', () => {
  it('validates the height setting and reads images saved without one as draped', () => {
    const d = emptyDocument();
    d.layers.dem = defaultLayerSettings('image');
    expect(validateDocument(structuredClone({ ...d, layers: { dem: { ...d.layers.dem, height: { scale: 3.28084, offset: -10 } } } })).layers.dem).toMatchObject({
      height: { scale: 3.28084, offset: -10 },
    });
    expect(() => validateDocument({ ...d, layers: { dem: { ...d.layers.dem, height: { scale: 0, offset: 0 } } } })).toThrow(/scale/);
    expect(() => validateDocument({ ...d, layers: { dem: { ...d.layers.dem, height: { scale: 1 } } } })).toThrow(/height/);
    const { height: _, ...old } = d.layers.dem as unknown as Record<string, unknown>;
    const upgraded = upgradeDocument({ ...d, layers: { dem: old } }) as ViewerDocument;
    expect(validateDocument(upgraded).layers.dem).toMatchObject({ height: null });
  });
});

describe('hole coordinate systems', () => {
  it('validates a hole crs and reads holes saved without one as in their set\'s', () => {
    const d = emptyDocument();
    d.layers.h = defaultLayerSettings('hole');
    expect(d.layers.h).toMatchObject({ crs: null });
    expect(validateDocument({ ...d, layers: { h: { ...d.layers.h, crs: 'EPSG:26915' } } }).layers.h).toMatchObject({ crs: 'EPSG:26915' });
    expect(() => validateDocument({ ...d, layers: { h: { ...d.layers.h, crs: '  ' } } })).toThrow(/crs/);
    const { crs: _, ...old } = d.layers.h as unknown as Record<string, unknown>;
    expect(validateDocument(upgradeDocument({ ...d, layers: { h: old } })).layers.h).toMatchObject({ crs: null });
  });
});

describe('kept fetches', () => {
  const footprint = {
    corners: [[0, 0], [10, 0], [10, 10], [0, 10]],
    polygon: [[0, 0], [10, 0], [10, 10], [0, 10]],
    bbox: [0, 0, 10, 10],
    center: [5, 5],
    groundMetersPerPixel: 2,
    clipped: false,
    missesGround: false,
  };
  function withKept(): ViewerDocument {
    const d = emptyDocument();
    d.layers['dem-1'] = defaultLayerSettings('points', { visible: true });
    d.fetched = { 'dem-1': { source: 'dem', label: 'DEM 1', footprint, settings: { budget: 5 } } } as unknown as ViewerDocument['fetched'];
    return d;
  }

  it('validates them, and upgrades documents without any', () => {
    expect(validateDocument(withKept()).fetched['dem-1'].label).toBe('DEM 1');
    const orphan = withKept();
    delete (orphan.layers as Record<string, unknown>)['dem-1'];
    expect(() => validateDocument(orphan)).toThrow(/no entry in layers/);
    const blind = withKept();
    blind.fetched['dem-1'].footprint = { ...footprint, missesGround: true } as never;
    expect(() => validateDocument(blind)).toThrow(/footprint/);
    const { fetched: _, ...old } = emptyDocument();
    expect((upgradeDocument(old) as ViewerDocument).fetched).toEqual({});
  });

  it('keeps a kept fetch whose source the viewer has, with its settings, and drops it otherwise', () => {
    const view = withKept();
    view.layers['dem-1'] = { ...view.layers['dem-1'], pointSize: 5 } as never;
    const { doc, ignored } = documentFor({ layers: [], remote: [{ id: 'dem', defaultSettings: {} }] }, view);
    expect(doc.fetched['dem-1'].label).toBe('DEM 1');
    expect(doc.layers['dem-1']).toMatchObject({ pointSize: 5 });
    expect(ignored).toEqual([]);
    const other = documentFor({ layers: [], remote: [] }, view);
    expect(other.doc.fetched).toEqual({});
    expect(other.doc.layers).toEqual({});
    expect(other.ignored).toEqual(['dem-1']);
  });

  it('marks changed kept fetches in diffs', () => {
    const a = withKept();
    const b = structuredClone(a);
    b.fetched['dem-1'].label = 'Renamed';
    expect(diffDocuments(a, b).fetched).toEqual(['dem-1']);
    expect(diffDocuments(a, a).fetched).toEqual([]);
  });
});

describe('scale bar', () => {
  it('starts hidden at the corner, validates, and is upgraded into documents saved before it', () => {
    const d = base();
    expect(d.scene.scaleBar).toEqual({ visible: false, at: null });
    const placed = mutate((m) => (m.scene.scaleBar = { visible: true, at: [10, -20.5] }));
    expect(validateSchema(placed)).toBe(true);
    expect(validateDocument(placed).scene.scaleBar.at).toEqual([10, -20.5]);
    for (const bad of [{ visible: 'yes', at: null }, { visible: true, at: [1] }, { visible: true, at: [1, 'x'] }, { visible: true }]) {
      const doc = mutate((m) => (m.scene.scaleBar = bad));
      expect(validateSchema(doc)).toBe(false);
      expect(() => validateDocument(doc)).toThrow('scene.scaleBar');
    }
    const old = mutate((m) => delete m.scene.scaleBar);
    expect(validateDocument(upgradeDocument(old)).scene.scaleBar).toEqual({ visible: false, at: null });
  });

  it('is named in a diff when it changes', () => {
    const a = base();
    const store = new DocumentStore(a);
    store.set(['scene', 'scaleBar', 'visible'], true, 'ui');
    expect(diffDocuments(a, store.doc).scaleBar).toBe(true);
    expect(diffDocuments(store.doc, store.doc).scaleBar).toBe(false);
  });
});

describe('measurement', () => {
  it('starts empty, validates, and is upgraded into documents saved before it', () => {
    expect(base().measurement).toEqual({ points: [], on: [] });
    const good = mutate((m) => (m.measurement = { points: [[1, 2, -3.5], [4, 5, 6]], on: ['a', null] }));
    expect(validateSchema(good)).toBe(true);
    expect(validateDocument(good).measurement.on).toEqual(['a', null]);
    const bads = [
      { points: [[1, 2]], on: [null] },
      { points: [[1, 2, 'x']], on: [null] },
      { points: [[1, 2, 3]], on: [''] },
      { points: [[1, 2, 3]] },
      { points: Array.from({ length: 101 }, () => [0, 0, 0]), on: Array(101).fill(null) },
    ];
    for (const bad of bads) {
      const doc = mutate((m) => (m.measurement = bad));
      expect(validateSchema(doc)).toBe(false);
      expect(() => validateDocument(doc)).toThrow('measurement');
    }
    // Lengths that differ are only caught by validateDocument.
    expect(() => validateDocument(mutate((m) => (m.measurement = { points: [[1, 2, 3]], on: [] })))).toThrow('measurement.on');
    const old = mutate((m) => delete m.measurement);
    expect(validateDocument(upgradeDocument(old)).measurement).toEqual({ points: [], on: [] });
  });
});
