import { fetch } from 'expo/fetch';
import { chatModel as makeChatModel } from '../../demo-content/model.ts';
import type { LlmConfig } from '../../demo-content/model.ts';
export { demoModel } from '../../demo-content/model.ts';
export type { LlmConfig } from '../../demo-content/model.ts';

declare const process: { env: Record<string, string | undefined> };

/** La configuración del modelo, o null si no está puesta. */
export function llmConfig(): LlmConfig | null {
  // Expo sólo sustituye las variables escritas así, enteras: process.env.EXPO_PUBLIC_…
  const url = process.env.EXPO_PUBLIC_PACAI_LLM_URL;
  const model = process.env.EXPO_PUBLIC_PACAI_LLM_MODEL;
  const apiKey = process.env.EXPO_PUBLIC_PACAI_LLM_KEY;
  if (!url || !model) return null;
  return { url, model, ...(apiKey ? { apiKey } : {}) };
}

export function chatModel(config: LlmConfig) {
  return makeChatModel(config, fetch);
}
