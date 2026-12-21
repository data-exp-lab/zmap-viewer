/** dBASE III+ tables, as used for shapefile attributes. The bytes are untrusted. */

export interface DbfField {
  name: string;
  /** `C` text, `N` and `F` numbers, `D` dates, `L` logical; other types are read as text. */
  type: string;
  length: number;
  decimals: number;
}

export type DbfValue = string | number | null;

export interface DbfTable {
  fields: DbfField[];
  /** The field names. */
  header: string[];
  /** Every value as text, '' where missing; dates as ISO `YYYY-MM-DD`. */
  rows: string[][];
  /** The same rows with numbers as numbers and null where missing. */
  values: DbfValue[][];
  /** The 1-based record number of each row, which links it to its shape; deleted rows are left out. */
  recordNumbers: Uint32Array;
  /** Records in the file, deleted ones included: the number of shapes it goes with. */
  records: number;
}

export interface DbfOptions {
  /** The text of the `.cpg` file beside the table, naming its encoding. */
  cpg?: string;
}

const DELETED = 0x2a;
const END_OF_FIELDS = 0x0d;

function textDecoder(cpg: string | undefined): TextDecoder {
  const name = cpg?.replace(/^\uFEFF/, '').trim() || 'utf-8';
  try {
    return new TextDecoder(name);
  } catch {
    return new TextDecoder('windows-1252');
  }
}

/** A field's text and its typed value. */
function fieldValue(type: string, raw: string): [string, DbfValue] {
  const text = raw.replace(/[\0 ]+$/, '');
  const trimmed = text.trim();
  if (trimmed === '') return ['', null];
  if (type === 'N' || type === 'F') {
    // Writers fill a number that does not fit its field with '*', which is not finite either.
    const n = Number(trimmed);
    return Number.isFinite(n) ? [trimmed, n] : ['', null];
  }
  if (type === 'D') {
    const m = /^(\d{4})(\d{2})(\d{2})$/.exec(trimmed);
    if (!m || trimmed === '00000000') return ['', null];
    const iso = `${m[1]}-${m[2]}-${m[3]}`;
    return [iso, iso];
  }
  if (type === 'L') return trimmed === '?' ? ['', null] : [trimmed, trimmed];
  return [text, text];
}

export function parseDbf(bytes: Uint8Array, opts: DbfOptions = {}): DbfTable {
  if (bytes.length < 32) throw new Error(`dBASE file is truncated: ${bytes.length} bytes, too short for its header`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(4, true);
  const headerLength = view.getUint16(8, true);
  const recordLength = view.getUint16(10, true);
  if (headerLength < 33 || headerLength > bytes.length) throw new Error(`dBASE header length ${headerLength} is impossible for a file of ${bytes.length} bytes`);

  const decoder = textDecoder(opts.cpg);
  const fields: DbfField[] = [];
  let width = 1;
  let at = 32;
  while (at < headerLength && bytes[at] !== END_OF_FIELDS) {
    if (at + 32 > headerLength) throw new Error('dBASE field definitions run past the header');
    const nameBytes = bytes.subarray(at, at + 11);
    const end = nameBytes.indexOf(0);
    const name = decoder.decode(end < 0 ? nameBytes : nameBytes.subarray(0, end)).trim();
    const field: DbfField = { name, type: String.fromCharCode(bytes[at + 11]).toUpperCase(), length: bytes[at + 16], decimals: bytes[at + 17] };
    if (field.length === 0) throw new Error(`dBASE field ${name} has no length`);
    width += field.length;
    fields.push(field);
    at += 32;
  }
  if (fields.length === 0) throw new Error('dBASE table has no fields');
  if (width > recordLength) throw new Error(`dBASE fields take ${width} bytes but records have ${recordLength}`);
  if (count * recordLength > bytes.length - headerLength) {
    throw new Error(`dBASE file is truncated: ${count} records of ${recordLength} bytes do not fit in ${bytes.length} bytes`);
  }

  const rows: string[][] = [];
  const values: DbfValue[][] = [];
  const recordNumbers = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    let p = headerLength + i * recordLength;
    if (bytes[p] === DELETED) continue;
    p++;
    const row = new Array<string>(fields.length);
    const typed = new Array<DbfValue>(fields.length);
    for (let k = 0; k < fields.length; k++) {
      const { type, length } = fields[k];
      [row[k], typed[k]] = fieldValue(type, decoder.decode(bytes.subarray(p, p + length)));
      p += length;
    }
    recordNumbers[rows.length] = i + 1;
    rows.push(row);
    values.push(typed);
  }
  return { fields, header: fields.map((f) => f.name), rows, values, recordNumbers: recordNumbers.slice(0, rows.length), records: count };
}
