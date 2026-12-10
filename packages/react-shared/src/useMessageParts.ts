import { useMemo } from 'react';
import { parseMessage } from '@pacai-ui/lang-core';
import type { RenderedMessagePart as MessagePart, Screens } from '@pacai-ui/lang-core';

// `parseMessage` cambia `screens` (sube la revisión): cada mensaje se aplica una sola vez, aunque se dibuje muchas.
const parsed = new WeakMap<Screens, Map<string, MessagePart[]>>();

function parseOnce(text: string, screens: Screens): MessagePart[] {
  let cache = parsed.get(screens);
  if (!cache) parsed.set(screens, (cache = new Map()));
  let parts = cache.get(text);
  if (!parts) cache.set(text, (parts = parseMessage(text, screens)));
  return parts;
}

export function useMessageParts(text: string, screens: Screens): MessagePart[] {
  return useMemo(() => parseOnce(text, screens), [text, screens]);
}
