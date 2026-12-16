import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020';
import { describe, expect, it, vi } from 'vitest';
import { COLORMAPS } from './colormaps';
import { diffDocuments } from './diff';
import { documentFor, emptyDocument, validateDocument, type ViewerDocument } from './document';
import { DocumentStore } from './store';
import { MAX_VIEW_BYTES, parseView, parseViewHash, readViewFile, serializeView, viewHash, ViewTooLargeError } from './viewFile';

const schema = JSON.parse(readFileSync('schemas/viewer-document.schema.json', 'utf8'));
const validateSchema = new Ajv2020({ strict: true, allowUnionTypes: true }).compile(schema);

const target = {
  surfaceIds: ['a', 'b'],
  remote: [{ id: 'dem', defaultSettings: { resolution: 1, budget: 1_000_000 } }],
};
const base = (): ViewerDocument => documentFor(target).doc;
const camera = { position: [2, -2, 1], focalPoint: [0, 0, 0], viewUp: [0, 0, 1], viewAngle: 30, parallel: false, parallelScale: 1 };

const mutate = (f: (d: Record<string, any>) => void): unknown => {
  const d = structuredClone(base()) as Record<string, any>;
  f(d);
  return d;
};

const cases: [string, unknown, boolean][] = [
  ['empty', emptyDocument(), true],
  ['for a dataset', base(), true],
  ['with camera', mutate((d) => (d.camera = camera)), true],
  ['drape on a surface', mutate((d) => (d.boundaries.drapeTarget = 'a')), true],
  ['wrong version', mutate((d) => (d.v = 2)), false],
  ['unknown key', mutate((d) => (d.extra = 1)), false],
  ['unknown scene key', mutate((d) => (d.scene.ve = 3)), false],
  ['VE out of range', mutate((d) => (d.scene.verticalExaggeration = 0)), false],
  ['bad color mode', mutate((d) => (d.scene.colorMode = 'rainbow')), false],
  ['bad colormap', mutate((d) => (d.scene.colormap = 'jet')), false],
  ['opacity over 1', mutate((d) => (d.surfaces.a.opacity = 1.5)), false],
  ['missing surface key', mutate((d) => delete d.surfaces.a.visible), false],
  ['bad line color', mutate((d) => (d.boundaries.state.color = 'black')), false],
  ['line width out of range', mutate((d) => (d.boundaries.county.width = 20)), false],
  ['remote setting not a number', mutate((d) => (d.remote.dem.settings.budget = 'lots')), false],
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

  it('lists the same colormaps as the viewer', () => {
    expect(schema.$defs.colormap.enum).toEqual([...COLORMAPS]);
  });
});

describe('documentFor', () => {
  it('fills defaults and keeps matching values from a saved view', () => {
    const saved = mutate((d) => {
      d.surfaces.a.opacity = 0.3;
      d.surfaces.gone = { visible: true, opacity: 1 };
      d.remote.dem.settings = { resolution: 4 };
      d.remote.other = d.remote.dem;
      d.boundaries.drapeTarget = 'gone';
    }) as ViewerDocument;
    const { doc, ignored } = documentFor({ ...target, surfaceIds: ['a', 'c'] }, saved);
    expect(doc.surfaces).toEqual({ a: { visible: true, opacity: 0.3 }, c: { visible: true, opacity: 1 } });
    expect(doc.remote.dem.settings).toEqual({ resolution: 4, budget: 1_000_000 });
    expect(Object.keys(doc.remote)).toEqual(['dem']);
    expect(doc.boundaries.drapeTarget).toBeNull();
    expect(ignored.sort()).toEqual(['b', 'gone', 'other']);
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
        { path: ['surfaces', 'a', 'opacity'], value: 0.5 },
        { path: ['surfaces', 'b', 'opacity'], value: 1 },
      ],
      'ui',
    );
    expect(effective).toEqual([{ path: ['surfaces', 'a', 'opacity'], value: 0.5 }]);
    expect(store.doc.surfaces.a.opacity).toBe(0.5);
    expect(before.surfaces.a.opacity).toBe(1);
    expect(store.doc.surfaces.b).toBe(before.surfaces.b);
    expect(store.doc.remote).toBe(before.remote);
    expect(listener).toHaveBeenCalledWith(store.doc, before, effective, 'ui');
    store.apply([{ path: ['surfaces', 'a', 'opacity'], value: 0.5 }], 'ui');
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
    expect(Object.keys(store.doc.surfaces)).toEqual(['a', 'b']);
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
        { path: ['surfaces', 'b', 'visible'], value: false },
        { path: ['boundaries', 'county', 'width'], value: 2 },
        { path: ['remote', 'dem', 'settings', 'resolution'], value: 3 },
        { path: ['remote', 'dem', 'visible'], value: true },
        { path: ['camera'], value: camera },
      ],
      'ui',
    );
    const d = diffDocuments(a, store.doc);
    expect(d.verticalExaggeration).toBe(true);
    expect(d.colorMode).toBe(false);
    expect(d.surfaces).toEqual(['b']);
    expect(d.lines).toEqual(['county']);
    expect(d.lineFields).toEqual({ county: ['width'] });
    expect(d.drapeTarget).toBe(false);
    expect(d.remote).toEqual({ dem: { fields: ['visible'], settings: ['resolution'] } });
    expect(d.camera).toBe(true);
  });

  it('finds nothing between equal documents', () => {
    const d = diffDocuments(base(), base());
    expect(d.surfaces).toEqual([]);
    expect(d.remote).toEqual({});
    expect(d.camera || d.verticalExaggeration || d.drapeTarget).toBe(false);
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
    const huge = { ...doc, surfaces: Object.fromEntries(Array.from({ length: 40_000 }, (_, i) => [`s${i}`, { visible: true, opacity: 1 }])) };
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
    expect(() => parseView('{"v":1}')).toThrow(/missing/);
  });
});
