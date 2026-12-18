import { useMemo } from 'react';
import { parseMessage } from '@pacai-ui/lang-core';
import type { RenderedMessagePart as MessagePart, Screens } from '@pacai-ui/lang-core';

// `parseMessage` changes `screens` (it bumps the revision): each message is applied only once, even if it is drawn many
// times. Without `id`, two messages with the same text are the same message.
const parsed = new WeakMap<Screens, Map<string, MessagePart[]>>();

function parseOnce(text: string, screens: Screens, id?: string | number): MessagePart[] {
  let cache = parsed.get(screens);
  if (!cache) parsed.set(screens, (cache = new Map()));
  const key = id === undefined ? `t${text}` : `i${id}\n${text}`;
  let parts = cache.get(key);
  if (!parts) cache.set(key, (parts = parseMessage(text, screens)));
  return parts;
}

export function useMessageParts(text: string, screens: Screens, id?: string | number): MessagePart[] {
  return useMemo(() => parseOnce(text, screens, id), [text, screens, id]);
}
