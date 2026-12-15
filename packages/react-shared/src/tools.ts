import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { RefObject } from 'react';
import { MAX_DEPTH, ToolRuntime, hasQuery, isVisible } from '@pacai-ui/lang-core';
import type { Json, MutationStatus, QueryStatus, ScreenState, ToolProvider, ToolSnapshot, UINode } from '@pacai-ui/lang-core';
import type { SharedScreenProps } from './screen.tsx';

const NO_TOOLS = Object.freeze({});
const NO_NODES: UINode[] = [];
const WAITING: QueryStatus = { status: 'waiting' };

export function useScreenTools(props: SharedScreenProps, map: Record<string, UINode>, state: ScreenState,
  lastTextKey: RefObject<string | undefined>): { runtime: ToolRuntime; status: ToolSnapshot; active: UINode[]; queryOf(node: UINode): NodeQuery | undefined } {
  const { toolProvider, toolSession, view, rev, version, partial } = props;
  const tools = props.catalog?.tools ?? NO_TOOLS;
  // Un catálogo `{ tools }` a secas no dice qué props de los componentes propios admiten una consulta: sólo valen las de los base.
  const destinations = props.catalog && 'queryProps' in props.catalog ? props.catalog : undefined;
  const { ttlMs, maxEntries, debounceMs } = props.toolCache ?? {};
  const providerRef = useRef(toolProvider);
  const runtime = useMemo(() => new ToolRuntime(NO_TOOLS), [toolSession]);
  const provider = useMemo<ToolProvider>(() => (request) => {
    const current = providerRef.current;
    return current ? current(request) : Promise.reject(new Error('Falta el proveedor de herramientas.'));
  }, []);
  const active = useMemo(() => {
    if (version !== '1.1' || partial) return NO_NODES;
    const nodes: UINode[] = [];
    const seen = new Set<string>();
    function visit(node: UINode | undefined, depth: number) {
      if (!node || depth >= MAX_DEPTH || seen.has(node.id) || !isVisible(node, state)) return;
      seen.add(node.id);
      nodes.push(node);
      for (const child of node.children ?? []) visit(map[child], depth + 1);
    }
    visit(map.root, 0);
    return nodes;
  }, [version, partial, map, state]);

  useEffect(() => () => runtime.dispose(), [runtime]);
  useEffect(() => { providerRef.current = toolProvider; }, [toolProvider]);
  const hasProvider = toolProvider !== undefined;
  useEffect(() => {
    runtime.configure(tools, hasProvider ? provider : undefined, { ttlMs, maxEntries, debounceMs }, destinations);
    runtime.update(active, state, { view, rev }, lastTextKey.current);
  }, [runtime, tools, destinations, hasProvider, provider, ttlMs, maxEntries, debounceMs, active, state, view, rev, lastTextKey]);

  const status = useSyncExternalStore(runtime.subscribe, runtime.getSnapshot, runtime.getSnapshot);
  const queryOf = useCallback((node: UINode): NodeQuery | undefined => {
    if (version !== '1.1' || !hasQuery(node, destinations)) return undefined;
    const result = status.queries[node.id] ?? WAITING;
    if (result.status !== 'ready') return { status: result };
    const values = runtime.queryValues(node);
    return values ? { status: result, values } : { status: WAITING };
  }, [version, destinations, status, runtime]);
  return { runtime, status, active, queryOf };
}

/** La consulta de una pieza: su estado y, cuando está lista, el valor de cada prop que la lleva. */
export interface NodeQuery { status: QueryStatus; values?: Readonly<Record<string, Json>> }

export interface ToolStatusProps {
  query?: QueryStatus;
  mutation?: MutationStatus;
  retry(): void;
}

export type { ToolCacheOptions, ToolProvider, ToolRequest } from '@pacai-ui/lang-core';
export { ToolTransportError } from '@pacai-ui/lang-core';
