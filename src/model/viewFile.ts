import { DocumentError, upgradeDocument, validateDocument, type ViewerDocument } from './document';

/** Largest saved view accepted, as JSON text, from a file, a link or a peer. */
export const MAX_VIEW_BYTES = 1_000_000;

const VIEW_PREFIX = '#view=';

export class ViewTooLargeError extends DocumentError {
  constructor(what: string) {
    super(`${what} is larger than the ${MAX_VIEW_BYTES / 1_000_000} MB limit for a saved view`);
    this.name = 'ViewTooLargeError';
  }
}

export function serializeView(doc: ViewerDocument): string {
  // A selection is a working state, not part of a view.
  const text = JSON.stringify(validateDocument({ ...doc, selectedLayers: [] }), null, 2) + '\n';
  if (new TextEncoder().encode(text).length > MAX_VIEW_BYTES) throw new ViewTooLargeError('This view');
  return text;
}

export function parseView(text: string): ViewerDocument {
  if (new TextEncoder().encode(text).length > MAX_VIEW_BYTES) throw new ViewTooLargeError('The view');
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    throw new DocumentError(`not JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
  return validateDocument(upgradeDocument(json));
}

/** Checks the size before reading the file. */
export async function readViewFile(file: Blob): Promise<ViewerDocument> {
  if (file.size > MAX_VIEW_BYTES) throw new ViewTooLargeError('The file');
  return parseView(await file.text());
}

function toBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new DocumentError('the view link is damaged');
  const s = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

async function collect(stream: ReadableStream<Uint8Array>, limit: number, what: string): Promise<Uint8Array> {
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new ViewTooLargeError(what);
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const bytesStream = (bytes: Uint8Array<ArrayBuffer>): ReadableStream<BufferSource> =>
  new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });

/** A URL fragment holding the view, compressed. */
export async function viewHash(doc: ViewerDocument): Promise<string> {
  const json = new TextEncoder().encode(serializeView(doc));
  const compressed = await collect(
    bytesStream(json).pipeThrough(new CompressionStream('deflate-raw')),
    MAX_VIEW_BYTES,
    'This view',
  );
  return VIEW_PREFIX + toBase64Url(compressed);
}

export function hasViewHash(hash: string): boolean {
  return hash.startsWith(VIEW_PREFIX);
}

/** Decompression stops at the size limit, so a small link cannot expand without bound. */
export async function parseViewHash(hash: string): Promise<ViewerDocument> {
  if (!hasViewHash(hash)) throw new DocumentError('not a view link');
  const encoded = hash.slice(VIEW_PREFIX.length);
  if (encoded.length > MAX_VIEW_BYTES) throw new ViewTooLargeError('The view link');
  let json: Uint8Array;
  try {
    json = await collect(
      bytesStream(fromBase64Url(encoded)).pipeThrough(new DecompressionStream('deflate-raw')),
      MAX_VIEW_BYTES,
      'The view link',
    );
  } catch (err) {
    if (err instanceof DocumentError) throw err;
    throw new DocumentError('the view link is damaged');
  }
  return parseView(new TextDecoder().decode(json));
}
