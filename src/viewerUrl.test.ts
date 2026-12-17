import { describe, expect, it } from 'vitest';
import { viewerUrl } from './viewerUrl';

describe('viewerUrl', () => {
  it('uses the configured viewer, else this page', () => {
    const here = { origin: 'https://example.test', pathname: '/viewer/' };
    expect(viewerUrl('https://hosted.example/zmap/', here)).toBe('https://hosted.example/zmap/');
    expect(viewerUrl(undefined, here)).toBe('https://example.test/viewer/');
    expect(viewerUrl('', here)).toBe('https://example.test/viewer/');
  });
});
