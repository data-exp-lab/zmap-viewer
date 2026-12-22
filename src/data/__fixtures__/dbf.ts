/** A dBASE III table of text fields, for tests. */
export function dbfBytes(header: readonly string[], rows: readonly (readonly string[])[], encoding: 'utf8' | 'latin1' = 'utf8'): Uint8Array {
  const encode = (s: string): Uint8Array => (encoding === 'latin1' ? Uint8Array.from(s, (c) => c.charCodeAt(0)) : new TextEncoder().encode(s));
  const widths = header.map((_, k) => Math.max(1, ...rows.map((r) => encode(r[k]).length)));
  const headerLength = 32 + 32 * header.length + 1;
  const recordLength = 1 + widths.reduce((a, b) => a + b, 0);
  const out = new Uint8Array(headerLength + recordLength * rows.length).fill(0x20);
  out.fill(0, 0, headerLength);
  const view = new DataView(out.buffer);
  out[0] = 3;
  view.setUint32(4, rows.length, true);
  view.setUint16(8, headerLength, true);
  view.setUint16(10, recordLength, true);
  header.forEach((name, k) => {
    const at = 32 + 32 * k;
    out.set(encode(name), at);
    out[at + 11] = 'C'.charCodeAt(0);
    out[at + 16] = widths[k];
  });
  out[headerLength - 1] = 0x0d;
  rows.forEach((row, i) => {
    let at = headerLength + i * recordLength + 1;
    row.forEach((value, k) => {
      out.set(encode(value), at);
      at += widths[k];
    });
  });
  return out;
}
