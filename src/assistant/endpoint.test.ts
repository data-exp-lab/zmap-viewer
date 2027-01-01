import { describe, expect, it, vi } from 'vitest';
import { assistantConfig } from './config';
import { endpointFetch, explainError, explainFailure, listModels } from './endpoint';

const gateway = assistantConfig({ VITE_ASSISTANT_URL: 'https://llm.example.org/v1' });
const personal = assistantConfig({ VITE_ASSISTANT_URL: 'https://llm.example.org/v1', VITE_ASSISTANT_AUTH: 'key' });

const seen = () => {
  const base = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('{}'));
  return { base, init: () => base.mock.calls[0][1]! };
};

describe('endpointFetch', () => {
  it('sends a gateway its cookies and no key', async () => {
    const { base, init } = seen();
    await endpointFetch(gateway, () => 'sk_never', base)('https://llm.example.org/v1/chat/completions', { method: 'POST' });
    expect(init().credentials).toBe('include');
    expect(new Headers(init().headers).has('Authorization')).toBe(false);
  });

  it('sends a personal key as a bearer token, without cookies, read at each request', async () => {
    const { base, init } = seen();
    let key: string | null = 'sk_one';
    const f = endpointFetch(personal, () => key, base);
    await f('https://llm.example.org/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
    expect(init().credentials).toBe('omit');
    const headers = new Headers(init().headers);
    expect(headers.get('Authorization')).toBe('Bearer sk_one');
    expect(headers.get('Content-Type')).toBe('application/json');
    key = null;
    await expect(f('https://llm.example.org/v1/models')).rejects.toThrow(/API key/);
    expect(base).toHaveBeenCalledTimes(1);
  });
});

describe('listModels', () => {
  it('lists the ids, sorted and once each', async () => {
    const f = vi.fn(async () => Response.json({ data: [{ id: 'qwen' }, { id: 'gpt-4o' }, { id: 'qwen' }, { name: 'no id' }] }));
    expect(await listModels(gateway, f)).toEqual(['gpt-4o', 'qwen']);
    expect(f).toHaveBeenCalledWith('https://llm.example.org/v1/models', { method: 'GET' });
  });

  it('says why it could not', async () => {
    const f = async () => new Response(JSON.stringify({ error: { message: 'bad key', code: 'invalid_api_key' } }), { status: 401 });
    await expect(listModels(personal, f)).rejects.toThrow(/did not accept the sign-in or key.*\(bad key\)/);
  });
});

describe('explaining failures', () => {
  it('names consent, quota and rate limits from the error code', () => {
    const body = (code: string) => JSON.stringify({ error: { code, message: 'm' } });
    expect(explainFailure(403, body('consent_required'))).toMatch(/needs your consent.*Model Dashboard/);
    expect(explainFailure(429, body('insufficient_quota'))).toMatch(/allowance.*used up/);
    expect(explainFailure(429, body('rate_limit_exceeded'))).toMatch(/Too many requests/);
    expect(explainFailure(500, 'not json')).toBe('The endpoint failed (HTTP 500).');
    expect(explainFailure(undefined)).toBe('The request failed.');
  });

  it('reads the status of a failed model call, and says when the endpoint could not be reached', () => {
    expect(explainError({ statusCode: 404, responseBody: '{"error":"no model x"}', message: 'Not Found' })).toMatch(/no such model.*\(no model x\)/);
    expect(explainError(new TypeError('Failed to fetch'))).toMatch(/Could not reach the endpoint/);
    expect(explainError(new Error('other'))).toBe('other');
  });
});
