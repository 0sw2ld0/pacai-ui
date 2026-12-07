/**
 * Cómo pedirle una pantalla a un modelo y dibujarla mientras responde.
 *
 * 1. El prompt de sistema sale del catálogo: `systemPrompt(catalog)` le enseña a escribir PACAI UI Lang con los
 *    componentes que esta app sabe dibujar (los 12 base y Metric).
 * 2. La respuesta llega a trozos (SSE) y cada trozo va a `push` de `usePacaiStream(catalog, { fenced: true })`, que
 *    separa el texto del bloque ```pacai-ui-lang y dibuja la pantalla mientras llega.
 * 3. Al terminar, `close()` da la foto final y los diagnósticos.
 *
 * Usa la API de chat compatible con OpenAI (`POST …/chat/completions` con `stream: true`), que ofrecen muchos
 * proveedores y servidores locales. Está apagado por defecto: se enciende con estas variables de entorno (en un
 * archivo `.env` que no se sube, o en la línea de órdenes):
 *
 *   EXPO_PUBLIC_PACAI_LLM_URL=https://tu-servidor.example/v1/chat/completions
 *   EXPO_PUBLIC_PACAI_LLM_MODEL=nombre-del-modelo
 *   EXPO_PUBLIC_PACAI_LLM_KEY=…            (opcional)
 *
 * Ojo: todo lo que empieza por EXPO_PUBLIC_ acaba dentro de la app, a la vista de quien la abra. Para algo que no
 * sea una prueba en tu máquina, apunta la URL a un servidor tuyo que guarde la clave y llame al proveedor.
 */
import { fetch } from 'expo/fetch';
import { systemPrompt } from '@pacai-ui/lang-core';
import type { Catalog } from '@pacai-ui/lang-core';

declare const process: { env: Record<string, string | undefined> };

export interface LlmConfig {
  url: string;
  model: string;
  apiKey?: string;
}

/** La configuración del modelo, o null si no está puesta (entonces la demo no lo ofrece). */
export function llmConfig(): LlmConfig | null {
  // Expo sólo sustituye las variables escritas así, enteras: process.env.EXPO_PUBLIC_…
  const url = process.env.EXPO_PUBLIC_PACAI_LLM_URL;
  const model = process.env.EXPO_PUBLIC_PACAI_LLM_MODEL;
  const apiKey = process.env.EXPO_PUBLIC_PACAI_LLM_KEY;
  if (!url || !model) return null;
  return { url, model, ...(apiKey ? { apiKey } : {}) };
}

export interface StreamScreenOptions {
  config: LlmConfig;
  catalog: Catalog;
  /** Lo que pide el usuario («a table of my open tickets with a priority filter»). */
  request: string;
  /** Cada trozo de texto del modelo, en orden: pásalo a `push` del stream. */
  onText: (chunk: string) => void;
  signal?: AbortSignal;
}

/** Pide la pantalla y va llamando a `onText` con cada trozo de la respuesta. Devuelve la respuesta entera. */
export async function streamScreen({ config, catalog, request, onText, signal }: StreamScreenOptions): Promise<string> {
  const response = await fetch(config.url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: config.model,
      stream: true,
      messages: [
        { role: 'system', content: systemPrompt(catalog) },
        { role: 'user', content: request },
      ],
    }),
    signal,
  });
  if (!response.ok || !response.body) {
    throw new Error(`El modelo respondió ${response.status}: ${await response.text().catch(() => '')}`.trim());
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let answer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    // Server-sent events: una línea `data: {…}` por trozo, y `data: [DONE]` al final.
    let newline: number;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return answer;
      try {
        const delta: unknown = JSON.parse(data)?.choices?.[0]?.delta?.content;
        if (typeof delta === 'string' && delta) {
          answer += delta;
          onText(delta);
        }
      } catch {
        // Una línea que no es JSON (un comentario del servidor): se ignora.
      }
    }
  }
  return answer;
}
