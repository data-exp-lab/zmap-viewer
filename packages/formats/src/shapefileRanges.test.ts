import { describe, expect, it } from 'vitest';
import type { ShxIndex } from './shapefile.ts';
import { planRecordReads, recordFromRange, type ReadRange } from './shapefileRanges.ts';

/** Records one after another from byte 100, the content of record i filled with i + 1. */
function file(lengths: number[]): { shp: Uint8Array; shx: ShxIndex } {
  const offsets: number[] = [];
  let at = 100;
  for (const length of lengths) {
    offsets.push(at);
    at += 8 + length;
  }
  const shp = new Uint8Array(at);
  const view = new DataView(shp.buffer);
  lengths.forEach((length, i) => {
    view.setInt32(offsets[i], i + 1);
    view.setInt32(offsets[i] + 4, length / 2);
    shp.fill(i + 1, offsets[i] + 8, offsets[i] + 8 + length);
  });
  return { shp, shx: { offsets: Uint32Array.from(offsets), lengths: Uint32Array.from(lengths) } };
}

const indices = (ranges: ReadRange[]) => ranges.map((r) => r.records.map((e) => e.index));
const slice = (shp: Uint8Array, r: ReadRange) => shp.slice(r.offset, r.offset + r.length);

describe('planRecordReads', () => {
  it('reads the smallest records first', () => {
    const { shx } = file([400, 20, 200, 40]);
    expect(indices(planRecordReads(shx, { maxBytes: 1 }))).toEqual([[1], [3], [2], [0]]);
  });

  it('joins records next to each other while the range stays within maxBytes', () => {
    const { shx } = file([12, 12, 12, 12, 12]);
    const ranges = planRecordReads(shx, { maxBytes: 40 });
    expect(indices(ranges)).toEqual([[0, 1], [2, 3], [4]]);
    expect(ranges.map((r) => [r.offset, r.length])).toEqual([[100, 40], [140, 40], [180, 20]]);
  });

  it('gives a record larger than maxBytes its own range, after the small ones', () => {
    const { shx } = file([10, 10, 1000, 10, 10]);
    const ranges = planRecordReads(shx, { maxBytes: 100 });
    expect(indices(ranges)).toEqual([[0, 1], [3, 4], [2]]);
    expect(ranges[2].length).toBe(1008);
  });

  it('does not join across a gap, and follows file order rather than index order', () => {
    const shx = { offsets: Uint32Array.of(200, 100, 120), lengths: Uint32Array.of(12, 12, 12) };
    expect(indices(planRecordReads(shx, { maxBytes: 1000 }))).toEqual([[1, 2], [0]]);
  });

  it('leaves out the records that `include` refuses', () => {
    const { shx } = file([12, 12, 12, 12, 12]);
    const ranges = planRecordReads(shx, { maxBytes: 1000, include: (i) => i !== 2 });
    expect(indices(ranges)).toEqual([[0, 1], [3, 4]]);
  });

  it('holds every record exactly once', () => {
    const lengths = Array.from({ length: 300 }, (_, i) => 4 + 2 * ((i * 7919) % 501));
    const ranges = planRecordReads(file(lengths).shx, { maxBytes: 2048 });
    expect(indices(ranges).flat().sort((a, b) => a - b)).toEqual(lengths.map((_, i) => i));
    for (const r of ranges) {
      expect(r.length).toBe(r.records.reduce((n, e) => n + 8 + e.length, 0));
      if (r.records.length > 1) expect(r.length).toBeLessThanOrEqual(2048);
    }
  });

  it('plans nothing for no records and refuses a maxBytes that is not positive', () => {
    expect(planRecordReads(file([]).shx, { maxBytes: 100 })).toEqual([]);
    for (const maxBytes of [0, -1, NaN]) expect(() => planRecordReads(file([4]).shx, { maxBytes })).toThrow('positive');
  });
});

describe('recordFromRange', () => {
  const { shp, shx } = file([12, 8, 20]);
  const [range] = planRecordReads(shx, { maxBytes: 1000 });

  it('returns the content of each record', () => {
    const bytes = slice(shp, range);
    for (const record of range.records) {
      expect(recordFromRange(range, bytes, record)).toEqual(new Uint8Array(record.length).fill(record.index + 1));
    }
  });

  it('refuses a header with another record number or length', () => {
    const at = range.records[1].offset - range.offset;
    for (const [field, value, message] of [[0, 7, 'found record 7'], [4, 3, 'index says 8']] as const) {
      const bytes = slice(shp, range);
      new DataView(bytes.buffer).setInt32(at + field, value);
      expect(() => recordFromRange(range, bytes, range.records[1])).toThrow(message);
    }
  });

  it('refuses bytes that are not the range, and a record outside it', () => {
    expect(() => recordFromRange(range, slice(shp, range).subarray(0, 10), range.records[0])).toThrow('read 10 bytes');
    const outside = { index: 3, offset: range.offset + range.length, length: 4 };
    expect(() => recordFromRange(range, slice(shp, range), outside)).toThrow('not within');
  });
});
