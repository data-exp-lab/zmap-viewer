/** The assistant's tool loop, run in the page with the Vercel AI SDK against the deployment's endpoint. */
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { DirectChatTransport, isStepCount, jsonSchema, tool, ToolLoopAgent, type ChatTransport, type ToolSet, type UIMessage } from 'ai';
import type { AssistantConfig } from './config';
import { endpointFetch, explainError } from './endpoint';
import { INSTRUCTIONS, type AssistantTool } from './tools';

/** The most model calls for one message: tool calls and their answers, then the reply. */
const MAX_STEPS = 12;

/**
 * The chat's transport. The model is read for each message, so the person can change it between
 * messages; `key` is their own API key in `key` builds.
 */
export function assistantTransport(config: AssistantConfig, tools: readonly AssistantTool[], model: () => string, key: () => string | null): ChatTransport<UIMessage> {
  const provider = createOpenAICompatible({ name: 'assistant', baseURL: config.url, fetch: endpointFetch(config, key) });
  const set: ToolSet = Object.fromEntries(
    tools.map((t) => [
      t.name,
      tool({ description: t.description, inputSchema: jsonSchema<Record<string, unknown>>(t.inputSchema), execute: (input) => t.run(input) }),
    ]),
  );
  let made: { model: string; transport: ChatTransport<UIMessage> } | null = null;
  const current = (): ChatTransport<UIMessage> => {
    const m = model();
    if (made?.model !== m) {
      const agent = new ToolLoopAgent({ model: provider(m), instructions: INSTRUCTIONS, tools: set, stopWhen: isStepCount(MAX_STEPS) });
      // The endpoint's failures are said in words (the default hides them). Its messages are typed by
      // the tools; the chat's are plain UIMessages.
      made = { model: m, transport: new DirectChatTransport({ agent, onError: explainError }) as unknown as ChatTransport<UIMessage> };
    }
    return made.transport;
  };
  return {
    sendMessages: (options) => current().sendMessages(options),
    reconnectToStream: (options) => current().reconnectToStream(options),
  };
}
