/** Talking to the assistant's endpoint outside the chat: how to sign requests, its models, and its errors in words. */
import type { AssistantConfig } from './config';

type Fetch = typeof fetch;

/** The browser's own fetch, taken when this loads: code that later replaces `fetch` does not see a key. */
const nativeFetch: Fetch = globalThis.fetch.bind(globalThis);

/**
 * Fetch for the endpoint. A gateway signs the person in with its cookies, also on another origin;
 * with a personal key, cookies stay home and the key goes in `Authorization`.
 */
export function endpointFetch(config: AssistantConfig, key: () => string | null, base: Fetch = nativeFetch): Fetch {
  if (config.auth === 'gateway') return (input, init) => base(input, { ...init, credentials: 'include' });
  return (input, init) => {
    const k = key();
    if (!k) return Promise.reject(new Error('Give your API key first.'));
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${k}`);
    return base(input, { ...init, headers, credentials: 'omit', referrerPolicy: 'no-referrer' });
  };
}

/** The ids of the models the endpoint offers (`GET /models`), sorted. */
export async function listModels(config: AssistantConfig, doFetch: Fetch): Promise<string[]> {
  const res = await doFetch(`${config.url}/models`, { method: 'GET' });
  if (!res.ok) throw new Error(explainFailure(res.status, await res.text().catch(() => '')));
  const body = (await res.json()) as { data?: { id?: unknown }[] };
  const ids = (body.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === 'string');
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
}

interface ErrorBody {
  error?: { code?: unknown; type?: unknown; message?: unknown } | string;
  message?: unknown;
}

function parsed(body: string): { code: string; message: string } {
  try {
    const b = JSON.parse(body) as ErrorBody;
    const e = typeof b.error === 'object' && b.error ? b.error : {};
    const message = typeof e.message === 'string' ? e.message : typeof b.error === 'string' ? b.error : typeof b.message === 'string' ? b.message : '';
    return { code: typeof e.code === 'string' ? e.code : typeof e.type === 'string' ? e.type : '', message };
  } catch {
    return { code: '', message: '' };
  }
}

/** What went wrong, for the person, from an HTTP status and the OpenAI-style error body. */
export function explainFailure(status: number | undefined, body = ''): string {
  const { code, message } = parsed(body);
  const said = message ? ` (${message.length > 200 ? `${message.slice(0, 197)}…` : message})` : '';
  if (code === 'consent_required') return `This model needs your consent before it can be used: acknowledge it in the endpoint's model list (Lumen's Model Dashboard), then try again${said}.`;
  if (code === 'insufficient_quota') return `Your allowance on the endpoint is used up for now${said}.`;
  if (code === 'rate_limit_exceeded' || status === 429) return `Too many requests: wait a moment and try again${said}.`;
  if (status === 401) return `The endpoint did not accept the sign-in or key: check it, or give a new one${said}.`;
  if (status === 403) return `The endpoint refused the request${said}.`;
  if (status === 404) return `The endpoint has no such model or path: check the model and the URL${said}.`;
  if (status !== undefined && status >= 500) return `The endpoint failed (HTTP ${status})${said}.`;
  return message || (status ? `HTTP ${status}` : 'The request failed.');
}

/** The chat's error in words: the endpoint's failure if it was one, else its own message. */
export function explainError(err: unknown): string {
  const e = err as { statusCode?: unknown; responseBody?: unknown; message?: unknown };
  if (typeof e?.statusCode === 'number') return explainFailure(e.statusCode, typeof e.responseBody === 'string' ? e.responseBody : '');
  if (err instanceof TypeError) return `Could not reach the endpoint (${err.message}). It may be down, or not allow this site.`;
  return typeof e?.message === 'string' ? e.message : String(err);
}
