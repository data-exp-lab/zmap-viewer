import { describe, expect, it } from 'vitest';
import { ASSISTANT, assistantConfig } from './config';

describe('assistant configuration', () => {
  it('is off unless the build turns it on', () => {
    expect(ASSISTANT).toBe(false);
  });

  it('defaults the gateway to the site, and trims what the build gives', () => {
    expect(assistantConfig({})).toEqual({ url: '/llm/v1', model: '', auth: 'gateway' });
    expect(assistantConfig({ VITE_ASSISTANT_URL: ' https://llm.example.org/v1/ ', VITE_ASSISTANT_MODEL: ' m ' })).toEqual({ url: 'https://llm.example.org/v1', model: 'm', auth: 'gateway' });
  });

  it('takes a personal key only when asked, and refuses other ways in', () => {
    expect(assistantConfig({ VITE_ASSISTANT_AUTH: 'key' }).auth).toBe('key');
    expect(assistantConfig({ VITE_ASSISTANT_AUTH: 'gateway' }).auth).toBe('gateway');
    expect(() => assistantConfig({ VITE_ASSISTANT_AUTH: 'keys' })).toThrow(/"gateway" or "key"/);
  });
});
