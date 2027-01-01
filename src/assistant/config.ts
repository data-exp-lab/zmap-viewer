/**
 * The assistant is compiled in only with `VITE_ASSISTANT=1`. The deploying organization chooses
 * the endpoint and how people reach it:
 * - `gateway` (the default): its gateway (`VITE_ASSISTANT_URL`) signs the person in, with a cookie
 *   say, and holds the model's credentials; the page never holds a key.
 * - `key` (`VITE_ASSISTANT_AUTH=key`): each person gives their own API key for the endpoint, such
 *   as a personal Lumen key. It is kept for the browser session only and sent only to that URL.
 */
export const ASSISTANT = import.meta.env.VITE_ASSISTANT === '1';

export type AssistantAuth = 'gateway' | 'key';

export interface AssistantConfig {
  /** The endpoint's OpenAI-compatible base URL, without a trailing slash. */
  url: string;
  /** The model to ask for; empty when the build did not name one, and the person picks it. */
  model: string;
  auth: AssistantAuth;
}

interface AssistantEnv {
  VITE_ASSISTANT_URL?: string;
  VITE_ASSISTANT_MODEL?: string;
  VITE_ASSISTANT_AUTH?: string;
}

const BUILT: AssistantEnv = {
  VITE_ASSISTANT_URL: import.meta.env.VITE_ASSISTANT_URL,
  VITE_ASSISTANT_MODEL: import.meta.env.VITE_ASSISTANT_MODEL,
  VITE_ASSISTANT_AUTH: import.meta.env.VITE_ASSISTANT_AUTH,
};

export function assistantConfig(env: AssistantEnv = BUILT): AssistantConfig {
  const auth = env.VITE_ASSISTANT_AUTH?.trim() ?? '';
  if (auth !== '' && auth !== 'gateway' && auth !== 'key') throw new Error(`VITE_ASSISTANT_AUTH must be "gateway" or "key", not ${JSON.stringify(auth)}`);
  return {
    url: (env.VITE_ASSISTANT_URL?.trim() || '/llm/v1').replace(/\/+$/, ''),
    model: env.VITE_ASSISTANT_MODEL?.trim() ?? '',
    auth: auth === 'key' ? 'key' : 'gateway',
  };
}
