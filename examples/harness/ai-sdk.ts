// PacaiConversation con el AI SDK de Vercel (`streamText`), con cualquier proveedor.
// AI_MODEL=openai/gpt-4.1-mini AI_GATEWAY_API_KEY=… npx tsx ai-sdk.ts
// Con un proveedor instalado (@ai-sdk/anthropic, @ai-sdk/openai…), cambia `model: modelId` por su modelo.
import { streamText } from 'ai';
import { PacaiConversation } from '@pacai-ui/lang-core';
import type { ModelFunction } from '@pacai-ui/lang-core';
import { catalog, pressFirst, print } from './common';

const modelId = process.env.AI_MODEL ?? 'openai/gpt-4.1-mini';

// El mensaje de sistema va en `instructions`; el resto, como mensajes.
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
