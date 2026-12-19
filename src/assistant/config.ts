/**
 * The assistant is compiled in only with `VITE_ASSISTANT=1`. The deploying organization chooses
 * the model: the page talks only to its gateway (`VITE_ASSISTANT_URL`), which signs the person in
 * and holds the model's credentials; the page never holds a key.
 */
export const ASSISTANT = import.meta.env.VITE_ASSISTANT === '1';

export interface AssistantConfig {
  /** The gateway's OpenAI-compatible base URL, without a trailing slash. */
  url: string;
  /** The model to ask for; empty when the build did not name one. */
  model: string;
}

interface AssistantEnv {
  VITE_ASSISTANT_URL?: string;
  VITE_ASSISTANT_MODEL?: string;
}

const BUILT: AssistantEnv = { VITE_ASSISTANT_URL: import.meta.env.VITE_ASSISTANT_URL, VITE_ASSISTANT_MODEL: import.meta.env.VITE_ASSISTANT_MODEL };

export function assistantConfig(env: AssistantEnv = BUILT): AssistantConfig {
  return { url: (env.VITE_ASSISTANT_URL?.trim() || '/llm/v1').replace(/\/+$/, ''), model: env.VITE_ASSISTANT_MODEL?.trim() ?? '' };
}
