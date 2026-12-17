/** An HTTP byte range, both ends inclusive. */
export interface ByteRange {
  start: number;
  end: number;
}

/**
 * The single range a `Range` header asks for, within a file of `size` bytes: null when there is no
 * usable header (serve the whole file), 'unsatisfiable' when it lies past the end. Several ranges
 * are answered with the first, as many servers do; geotiff.js then asks for the rest one by one.
 */
export function parseRange(header: string | null | undefined, size: number): ByteRange | null | 'unsatisfiable' {
  const m = /^bytes=(\d*)-(\d*)(?:,|$)/.exec(header?.trim() ?? '');
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start: number;
  let end: number;
  if (m[1] === '') {
    // A suffix range: the last n bytes.
    const n = Number(m[2]);
    if (n === 0) return 'unsatisfiable';
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || end < start) return 'unsatisfiable';
  return { start, end };
}

/** A Response for `blob` that honors a `Range` header, as a static file server would. */
export function blobResponse(blob: Blob, rangeHeader: string | null | undefined): Response {
  const range = parseRange(rangeHeader, blob.size);
  const type = { 'Content-Type': blob.type || 'application/octet-stream', 'Accept-Ranges': 'bytes' };
  if (range === null) return new Response(blob, { headers: type });
  if (range === 'unsatisfiable') return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${blob.size}` } });
  return new Response(blob.slice(range.start, range.end + 1), {
    status: 206,
    headers: { ...type, 'Content-Range': `bytes ${range.start}-${range.end}/${blob.size}` },
  });
}
