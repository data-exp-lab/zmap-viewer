/**
 * Which bytes of a large `.shp` to read, and in what order, from its `.shx`; for reading it in
 * parts over range requests or file slices.
 */
import type { ShxIndex } from './shapefile.ts';

const RECORD_HEADER_BYTES = 8;

export interface RecordEntry {
  /** 0-based, as the dBASE table's rows are. */
  index: number;
  /** Byte offset in the `.shp` of the record's header. */
  offset: number;
  /** Bytes of the record's content, which follows its header. */
  length: number;
}

export interface ReadRange {
  /** Byte offset in the `.shp`. */
  offset: number;
  length: number;
  /** In file order. */
  records: RecordEntry[];
}

/**
 * Byte ranges that hold every record once. Records next to each other in the file share a range of
 * at most `maxBytes`; a larger record has its own. Ranges with the smallest records on average
 * come first, which brings the most features soonest. With `include`, only the records it accepts
 * (by 0-based index) are read.
 */
export function planRecordReads(records: ShxIndex, { maxBytes, include }: { maxBytes: number; include?: (index: number) => boolean }): ReadRange[] {
  if (!(maxBytes > 0)) throw new Error(`maxBytes must be positive, not ${maxBytes}`);
  const inFileOrder = Array.from(records.offsets, (offset, index) => ({ index, offset, length: records.lengths[index] }))
    .filter((r) => !include || include(r.index))
    .sort((a, b) => a.offset - b.offset || a.index - b.index);
  const ranges: ReadRange[] = [];
  let open: ReadRange | undefined;
  for (const record of inFileOrder) {
    const size = RECORD_HEADER_BYTES + record.length;
    if (open && record.offset === open.offset + open.length && open.length + size <= maxBytes) {
      open.length += size;
      open.records.push(record);
    } else {
      open = { offset: record.offset, length: size, records: [record] };
      ranges.push(open);
    }
  }
  return ranges.sort((a, b) => a.length / a.records.length - b.length / b.records.length || a.offset - b.offset);
}

/**
 * The content of one record of `range`, given the range's bytes: a view of them, ready for
 * `parseMultiPatchRecord`. Throws if the record's header there disagrees with the `.shx`.
 */
export function recordFromRange(range: ReadRange, bytes: Uint8Array, record: RecordEntry): Uint8Array {
  const n = record.index + 1;
  if (bytes.length !== range.length) throw new Error(`read ${bytes.length} bytes for a range of ${range.length}`);
  const at = record.offset - range.offset;
  const end = at + RECORD_HEADER_BYTES + record.length;
  if (at < 0 || end > bytes.length) throw new Error(`record ${n} is not within the range at byte ${range.offset}`);
  const view = new DataView(bytes.buffer, bytes.byteOffset + at, RECORD_HEADER_BYTES);
  const number = view.getInt32(0);
  if (number !== n) throw new Error(`expected record ${n} at byte ${record.offset}, found record ${number}`);
  const length = view.getInt32(4) * 2;
  if (length !== record.length) throw new Error(`record ${n} has ${length} bytes, but the index says ${record.length}`);
  return bytes.subarray(at + RECORD_HEADER_BYTES, end);
}
