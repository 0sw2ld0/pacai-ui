import { useCallback, useMemo, useRef, useSyncExternalStore } from 'react';
import { PacaiStream } from '@pacai-ui/lang-core';
import type { Catalog, PacaiStreamOptions } from '@pacai-ui/lang-core';
export { PacaiStream } from '@pacai-ui/lang-core';
export type { PacaiStreamOptions, PacaiStreamSnapshot } from '@pacai-ui/lang-core';

/**
 * La pantalla que escribe un modelo, mientras llega: `push(trozo)` con lo que va llegando, `close()` al terminar.
 * Devuelve los nodos de ahora (para `<PacaiScreen nodes={…} />`), los diagnósticos y las reparaciones.
 *
 * ```tsx
 * const stream = usePacaiStream(catalog);
 * for await (const chunk of answer) stream.push(chunk);
 * stream.close();
 * return <PacaiScreen nodes={stream.nodes} onAction={send} />;
 * ```
 */
export function usePacaiStream(catalog: Catalog, options: PacaiStreamOptions = {}) {
  const ref = useRef<PacaiStream | null>(null);
  const fenced = options.fenced ?? false;
  if (ref.current === null) ref.current = new PacaiStream(catalog, { fenced, version: options.version });
  const stream = ref.current;
  const snapshot = useSyncExternalStore(stream.subscribe, stream.getSnapshot, stream.getSnapshot);
  const push = useCallback((chunk: string) => stream.push(chunk), [stream]);
  const close = useCallback(() => stream.close(), [stream]);
  const reset = useCallback(() => stream.reset(), [stream]);
  const retryRequest = useCallback(() => stream.retryRequest(), [stream]);
  const retry = useCallback((text: string) => stream.retry(text), [stream]);
  return useMemo(() => ({ ...snapshot, push, close, reset, retryRequest, retry, stream }),
    [snapshot, push, close, reset, retryRequest, retry, stream]);
}
