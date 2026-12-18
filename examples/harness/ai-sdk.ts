// PacaiConversation with the Vercel AI SDK (`streamText`), with any provider.
// AI_MODEL=openai/gpt-4.1-mini AI_GATEWAY_API_KEY=… npx tsx ai-sdk.ts
// With a provider installed (@ai-sdk/anthropic, @ai-sdk/openai…), replace `model: modelId` with its model.
import { streamText } from 'ai';
import { PacaiConversation } from '@pacai-ui/lang-core';
import type { ModelFunction } from '@pacai-ui/lang-core';
import { catalog, pressFirst, print } from './common';

const modelId = process.env.AI_MODEL ?? 'openai/gpt-4.1-mini';

// The system message goes in `instructions`; the rest, as messages.
const model: ModelFunction = (messages, { signal }) => {
  const [system, ...rest] = messages;
  const result = streamText({
    model: modelId,
    instructions: system.content,
    messages: rest.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
    abortSignal: signal,
  });
  return result.textStream;
};

const conv = new PacaiConversation({ catalog, model, system: 'You are a helpdesk assistant.' });
await conv.say('Show my open tickets: T-1 login fails (high), T-2 slow search (low).', { onEvent: print });
await pressFirst(conv);
console.log();
