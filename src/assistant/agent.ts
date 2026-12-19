/** The assistant's tool loop, run in the page with the Vercel AI SDK against the deployment's gateway. */
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { DirectChatTransport, isStepCount, jsonSchema, tool, ToolLoopAgent, type ToolSet } from 'ai';
import type { AssistantConfig } from './config';
import { INSTRUCTIONS, type AssistantTool } from './tools';

/** The most model calls for one message: tool calls and their answers, then the reply. */
const MAX_STEPS = 12;

export function assistantTransport(config: AssistantConfig, tools: readonly AssistantTool[]) {
  const gateway = createOpenAICompatible({
    name: 'gateway',
    baseURL: config.url,
    // The gateway signs the person in (a cookie, say), also when it is on another origin.
    fetch: (input, init) => fetch(input, { ...init, credentials: 'include' }),
  });
  const set: ToolSet = Object.fromEntries(
    tools.map((t) => [
      t.name,
      tool({ description: t.description, inputSchema: jsonSchema<Record<string, unknown>>(t.inputSchema), execute: (input) => t.run(input) }),
    ]),
  );
  const agent = new ToolLoopAgent({ model: gateway(config.model), instructions: INSTRUCTIONS, tools: set, stopWhen: isStepCount(MAX_STEPS) });
  return new DirectChatTransport({ agent });
}
