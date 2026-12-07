// PacaiConversation con el SDK oficial de OpenAI (chat.completions en streaming).
// OPENAI_API_KEY=… npx tsx openai.ts   (OPENAI_MODEL, opcional; OPENAI_BASE_URL sirve para cualquier API compatible)
import OpenAI from 'openai';
import { PacaiConversation } from '@pacai-ui/lang-core';
import type { ModelFunction } from '@pacai-ui/lang-core';
import { catalog, pressFirst, print } from './common';

const client = new OpenAI();   // lee OPENAI_API_KEY (y OPENAI_BASE_URL) del entorno
const modelName = process.env.OPENAI_MODEL ?? 'gpt-4.1-mini';

// Lo único que pone el arnés: los mensajes entran tal cual y sale el texto a trozos.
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
