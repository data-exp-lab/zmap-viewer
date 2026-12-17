import { describe, expect, it } from 'vitest';
import { blobResponse, parseRange } from './range';

describe('parseRange', () => {
  it.each([
    [undefined, null],
    ['', null],
    ['items=0-1', null],
    ['bytes=0-9', { start: 0, end: 9 }],
    ['bytes=90-', { start: 90, end: 99 }],
    ['bytes=-10', { start: 90, end: 99 }],
    ['bytes=95-200', { start: 95, end: 99 }],
    ['bytes=0-4, 10-14', { start: 0, end: 4 }],
    ['bytes=100-', 'unsatisfiable'],
    ['bytes=5-2', 'unsatisfiable'],
  ] as const)('%s', (header, want) => {
    expect(parseRange(header, 100)).toEqual(want);
  });
});

describe('blobResponse', () => {
  const blob = new Blob([Uint8Array.from({ length: 100 }, (_, k) => k)]);

  it('answers a range with 206 and its bytes', async () => {
    const res = blobResponse(blob, 'bytes=10-12');
    expect(res.status).toBe(206);
    expect(res.headers.get('Content-Range')).toBe('bytes 10-12/100');
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([10, 11, 12]);
  });

  it('answers no range with the whole file, and a range past the end with 416', async () => {
    expect((await blobResponse(blob, null).arrayBuffer()).byteLength).toBe(100);
    expect(blobResponse(blob, 'bytes=200-').status).toBe(416);
  });
});
