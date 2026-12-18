// PacaiConversation with the official OpenAI SDK (streaming chat.completions).
// OPENAI_API_KEY=… npx tsx openai.ts   (OPENAI_MODEL, optional; OPENAI_BASE_URL works for any compatible API)
import OpenAI from 'openai';
import { PacaiConversation } from '@pacai-ui/lang-core';
import type { ModelFunction } from '@pacai-ui/lang-core';
import { catalog, pressFirst, print } from './common';

const client = new OpenAI();   // reads OPENAI_API_KEY (and OPENAI_BASE_URL) from the environment
const modelName = process.env.OPENAI_MODEL ?? 'gpt-4.1-mini';

// The only thing the harness adds: messages go in as they are and the text comes out in chunks.
const model: ModelFunction = async function* (messages, { signal }) {
  const stream = await client.chat.completions.create({ model: modelName, messages, stream: true }, { signal });
  for await (const chunk of stream) {
    const delta = chunk.choices[0]?.delta?.content;
    if (delta) yield delta;
  }
};

const conv = new PacaiConversation({ catalog, model, system: 'You are a helpdesk assistant.' });
await conv.say('Show my open tickets: T-1 login fails (high), T-2 slow search (low).', { onEvent: print });
await pressFirst(conv);
console.log();
