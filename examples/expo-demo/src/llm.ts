import { fetch } from 'expo/fetch';
import type { ModelFunction } from '@pacai-ui/lang-core';

declare const process: { env: Record<string, string | undefined> };

export interface LlmConfig {
  url: string;
  model: string;
  apiKey?: string;
}

/** La configuración del modelo, o null si no está puesta. */
export function llmConfig(): LlmConfig | null {
  // Expo sólo sustituye las variables escritas así, enteras: process.env.EXPO_PUBLIC_…
  const url = process.env.EXPO_PUBLIC_PACAI_LLM_URL;
  const model = process.env.EXPO_PUBLIC_PACAI_LLM_MODEL;
  const apiKey = process.env.EXPO_PUBLIC_PACAI_LLM_KEY;
  if (!url || !model) return null;
  return { url, model, ...(apiKey ? { apiKey } : {}) };
}

/** Adapta Chat Completions a la función de modelo que usa PacaiConversation. */
export function chatModel(config: LlmConfig): ModelFunction {
  return async function* (messages, { signal }) {
    const response = await fetch(config.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
      },
      body: JSON.stringify({ model: config.model, stream: true, messages }),
      signal,
    });
    if (!response.ok || !response.body) {
      throw new Error(`El modelo respondió ${response.status}: ${await response.text().catch(() => '')}`.trim());
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        buffer += done ? decoder.decode() + '\n' : decoder.decode(value, { stream: true });
        // Server-sent events: una línea `data: {…}` por trozo, y `data: [DONE]` al final.
        let newline: number;
        while ((newline = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') return;
          let delta: unknown;
          try {
            delta = JSON.parse(data)?.choices?.[0]?.delta?.content;
          } catch {
            continue;
          }
          if (typeof delta === 'string' && delta) yield delta;
        }
        if (done) return;
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  };
}

export const demoModel: ModelFunction = async function* (messages) {
  const turn = messages.at(-2)?.content ?? '';
  const answer = turn.includes('[Acción en la pantalla]')
    ? 'The action reached the model.\n```pacai-ui-lang view=demo\nstatus Text "Action received."\n```\n'
    : 'Here is a sample screen.\n```pacai-ui-lang view=demo\n'
      + 'root Stack\n  status Text "Ready to send."\n'
      + '  send Button "Send test action" @press={"send":"demo"}\n```\n';
  for (let i = 0; i < answer.length; i += 4) {
    await new Promise<void>((resolve) => setTimeout(resolve, 24));
    yield answer.slice(i, i + 4);
  }
};
