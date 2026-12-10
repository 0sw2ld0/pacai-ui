import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { RefObject } from 'react';
import { MAX_DEPTH, ToolRuntime, isToolQuery, isVisible, queryProp } from '@pacai-ui/lang-core';
import type { MutationStatus, QueryStatus, ScreenState, ToolProvider, ToolSnapshot, UINode } from '@pacai-ui/lang-core';
import type { SharedScreenProps } from './screen.tsx';

const NO_TOOLS = Object.freeze({});
const NO_NODES: UINode[] = [];

export function useScreenTools(props: SharedScreenProps, map: Record<string, UINode>, state: ScreenState,
  lastTextKey: RefObject<string | undefined>): { runtime: ToolRuntime; status: ToolSnapshot; active: UINode[] } {
  const { toolProvider, toolSession, view, rev, version, partial } = props;
  const tools = props.catalog?.tools ?? NO_TOOLS;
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
    runtime.configure(tools, hasProvider ? provider : undefined, { ttlMs, maxEntries, debounceMs });
    runtime.update(active, state, { view, rev }, lastTextKey.current);
  }, [runtime, tools, hasProvider, provider, ttlMs, maxEntries, debounceMs, active, state, view, rev, lastTextKey]);

  const status = useSyncExternalStore(runtime.subscribe, runtime.getSnapshot, runtime.getSnapshot);
  return { runtime, status, active };
}

export function toolQueryOf(node: UINode) {
  const prop = queryProp(node.component);
  const query = prop ? node.props?.[prop] : undefined;
  return prop && isToolQuery(query) ? { prop, query } : undefined;
}

export interface ToolStatusProps {
  query?: QueryStatus;
  mutation?: MutationStatus;
  retry(): void;
}

export type { ToolCacheOptions, ToolProvider, ToolRequest } from '@pacai-ui/lang-core';
export { ToolTransportError } from '@pacai-ui/lang-core';
