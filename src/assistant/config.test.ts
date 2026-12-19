import { describe, expect, it } from 'vitest';
import { ASSISTANT, assistantConfig } from './config';

describe('assistant configuration', () => {
  it('is off unless the build turns it on', () => {
    expect(ASSISTANT).toBe(false);
  });

  it('defaults the gateway to the site, and trims what the build gives', () => {
    expect(assistantConfig({})).toEqual({ url: '/llm/v1', model: '' });
    expect(assistantConfig({ VITE_ASSISTANT_URL: ' https://llm.example.org/v1/ ', VITE_ASSISTANT_MODEL: ' m ' })).toEqual({ url: 'https://llm.example.org/v1', model: 'm' });
  });
});
