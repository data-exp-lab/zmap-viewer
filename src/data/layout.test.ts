import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020';
import { describe, expect, it } from 'vitest';
import { SYNTHETIC_LAYOUT } from '../../scripts/lib/synthetic.ts';
import { datasetFiles, validateLayout, validateSourceLayout } from './layout';

const schema = JSON.parse(readFileSync('schemas/layout.schema.json', 'utf8'));
const example = JSON.parse(readFileSync('schemas/layout.example.json', 'utf8'));
const validateSchema = new Ajv2020({ strict: true }).compile(schema);

const surface = { id: 'a_1', label: 'A', file: 'a', color: '#4e79a7' };
const base = { gridDir: 'grids', prjPath: 'p.prj', surfaces: [surface] };
const without = (o: Record<string, unknown>, k: string) => Object.fromEntries(Object.entries(o).filter(([key]) => key !== k));
const image = { id: 'photo', label: 'Photo', file: 'images/photo.tif' };
const withImage = (patch: Record<string, unknown>) => ({ ...base, images: [{ ...image, ...patch }] });
const holes = { id: 'wells', label: 'Wells', files: ['holes/collars.csv', 'holes/logs.csv'] };
const withHoles = (patch: Record<string, unknown>) => ({ ...base, holes: [{ ...holes, ...patch }] });
const data = { id: 'samples', label: 'Samples', type: 'point-table', files: ['points/samples.csv'] };
const withData = (patch: Record<string, unknown>) => ({ ...base, data: [{ ...data, ...patch }] });
const withSurface = (patch: Record<string, unknown>) => ({ ...base, surfaces: [{ ...surface, ...patch }] });

/** [name, layout, valid for source layouts, valid for fully listed layouts]; the latter defaults to the former. */
const cases: [string, unknown, boolean, boolean?][] = [
  ['minimal', base, true],
  ['with z-order', withSurface({ 'z-order': 3 }), true],
  ['with $schema', { ...base, $schema: './layout.schema.json' }, true],
  ['missing gridDir', without(base, 'gridDir'), false],
  ['missing prjPath', without(base, 'prjPath'), false],
  ['missing surfaces', without(base, 'surfaces'), true, false],
  ['empty surfaces', { ...base, surfaces: [] }, false],
  ['only a crs: an empty scene', { crs: 'EPSG:26916' }, true, false],
  ['only a prjPath, with empty lists', { prjPath: 'p.prj', surfaces: [], data: [] }, true],
  ['an empty scene without a crs', { surfaces: [] }, false],
  ['a grid directory and nothing in it', { crs: 'EPSG:26916', gridDir: 'grids', surfaces: [] }, false],
  ['empty surfaces with data', { ...base, surfaces: [], data: [data] }, true],
  ['empty surfaces with holes', { ...base, surfaces: [], holes: [holes] }, true],
  ['empty surfaces with empty data and holes', { ...base, surfaces: [], data: [], holes: [] }, false],
  ['empty surfaces with only an image', { ...base, surfaces: [], images: [image] }, false],
  ['only data, no gridDir', { crs: 'EPSG:26916', surfaces: [], data: [data] }, true],
  ['surfaces left out, no gridDir', { prjPath: 'p.prj', data: [data] }, false],
  ['listed surfaces with data, no gridDir', without({ ...base, data: [data] }, 'gridDir'), false],
  ['empty gridDir', { ...base, gridDir: '', surfaces: [], data: [data] }, false],
  ['surfaces not a list', { ...base, surfaces: '' }, false],
  ['data with frame', withData({ frame: false }), true],
  ['data with a frame that is not a boolean', withData({ frame: 'no' }), false],
  ['bad id', withSurface({ id: 'Bad-Id' }), false],
  ['bad color', withSurface({ color: 'red' }), false],
  ['missing label', { ...base, surfaces: [without(surface, 'label')] }, false],
  ['missing file', { ...base, surfaces: [without(surface, 'file')] }, false],
  ['non-numeric z-order', withSurface({ 'z-order': 'high' }), false],
  ['unknown top-level key', { ...base, colour: 'x' }, false],
  ['unknown surface key', withSurface({ zorder: 1 }), false],
  ['crsName', { ...base, crsName: 'X' }, false],
  ['with an image', withImage({}), true],
  ['image without a file', { ...base, images: [without(image, 'file')] }, false],
  ['image with an unknown key', withImage({ color: '#ffffff' }), false],
  ['image with a bad id', withImage({ id: 'Photo' }), false],
  ['with holes', withHoles({}), true],
  ['holes in metres', withHoles({ unit: 'm' }), true],
  ['holes in fathoms', withHoles({ unit: 'fathom' }), false],
  ['holes without files', withHoles({ files: [] }), false],
  ['with data', withData({}), true],
  ['data with options', withData({ options: { unit: 'm', x: 'east' } }), true],
  ['data without a type', { ...base, data: [without(data, 'type')] }, false],
  ['data with a bad type', withData({ type: 'Point Table' }), false],
  ['data without files', withData({ files: [] }), false],
  ['data with list options', withData({ options: ['x'] }), false],
  ['data with an unknown key', withData({ color: '#ffffff' }), false],
  ['holes with an unknown key', withHoles({ color: '#ffffff' }), false],
];

describe('layout schema and validateLayout', () => {
  it.each(cases)('%s', (_name, layout, valid, validListed = valid) => {
    expect(validateSchema(layout)).toBe(valid);
    if (valid) expect(() => validateSourceLayout(layout, 'x')).not.toThrow();
    else expect(() => validateSourceLayout(layout, 'x')).toThrow();
    if (validListed) expect(() => validateLayout(layout, 'x')).not.toThrow();
    else expect(() => validateLayout(layout, 'x')).toThrow();
  });

  it('names unknown keys', () => {
    expect(() => validateLayout({ ...base, colour: 'x' }, 'w')).toThrow('w: unknown key "colour"');
    expect(() => validateLayout(withSurface({ zorder: 1 }), 'w')).toThrow('w: surface a_1: unknown key "zorder"');
    expect(() => validateLayout({ ...base, crsName: 'X' }, 'w')).toThrow('unknown key "crsName"');
  });

  it('rejects duplicate surface ids', () => {
    expect(() => validateLayout({ ...base, surfaces: [surface, surface] }, 'w')).toThrow('duplicate surface id a_1');
  });

  it.each([
    ['../outside.tif'],
    ['images/../../outside.tif'],
    ['/etc/outside.tif'],
    ['https://example.com/a.tif'],
    ['images//a.tif'],
    ['images\\a.tif'],
  ])('refuses an image path that leaves the dataset: %s', (file) => {
    expect(() => validateLayout(withImage({ file }), 'w')).toThrow('inside the dataset directory');
  });

  it('refuses an image id that a surface has', () => {
    expect(() => validateLayout(withImage({ id: surface.id }), 'w')).toThrow('image id a_1 is already used');
  });

  it.each([
    ['example file', example],
    ['synthetic layout', SYNTHETIC_LAYOUT],
  ])('%s passes both', (_n, layout) => {
    expect(validateSchema(layout)).toBe(true);
    expect(() => validateLayout(layout, 'x')).not.toThrow();
  });
});

describe('surface formats', () => {
  const layout = (format: unknown) => ({ gridDir: 'g', prjPath: 'p.prj', surfaces: [{ id: 'a', label: 'A', file: 'a', color: '#123456', format }] });
  it('accepts known formats in the schema and validateLayout alike', () => {
    expect(validateSchema(layout('zmap'))).toBe(true);
    expect(validateLayout(layout('zmap'), 'test').surfaces[0].format).toBe('zmap');
  });
  it('accepts every surface format, and refuses others', () => {
    for (const f of ['zmap', 'esri-ascii', 'surfer', 'geotiff']) {
      expect(validateSchema(layout(f))).toBe(true);
      expect(() => validateLayout(layout(f), 'test')).not.toThrow();
    }
    expect(validateSchema(layout('netcdf'))).toBe(false);
    expect(() => validateLayout(layout('netcdf'), 'test')).toThrow(/unknown format "netcdf".*zmap/);
  });
});

describe('hole sets in a layout', () => {
  it('refuses files outside the dataset and ids already used', () => {
    expect(() => validateSourceLayout(withHoles({ files: ['../secret.csv'] }), 'x')).toThrow('inside the dataset directory');
    expect(() => validateSourceLayout({ ...withHoles({ id: 'photo' }), images: [image] }, 'x')).toThrow('already used');
  });
});

describe('data entries in a layout', () => {
  it('refuses files outside the dataset and ids already used, and lists their files', () => {
    expect(() => validateSourceLayout(withData({ files: ['../secret.csv'] }), 'x')).toThrow('inside the dataset directory');
    expect(() => validateSourceLayout(withData({ files: ['/etc/passwd'] }), 'x')).toThrow('inside the dataset directory');
    expect(() => validateSourceLayout(withData({ id: 'a_1' }), 'x')).toThrow('already used');
    expect(datasetFiles(validateLayout(withData({}), 'x'))).toContain('points/samples.csv');
  });
});
