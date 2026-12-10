import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { RefObject } from 'react';
import { MAX_DEPTH, ToolRuntime, isToolQuery, isVisible, queryProp } from '@pacai-ui/lang-core';
import type { MutationStatus, QueryStatus, ScreenState, ToolSnapshot, UINode } from '@pacai-ui/lang-core';
import type { SharedScreenProps } from './screen.tsx';

const NO_TOOLS = Object.freeze({});
const NO_NODES: UINode[] = [];

export function useScreenTools(props: SharedScreenProps, map: Record<string, UINode>, state: ScreenState,
  lastTextKey: RefObject<string | undefined>): { runtime: ToolRuntime; status: ToolSnapshot; active: UINode[] } {
  const { toolProvider, view, rev, version, partial } = props;
  const tools = props.catalog?.tools ?? NO_TOOLS;
  const { ttlMs, maxEntries, debounceMs } = props.toolCache ?? {};
  const runtime = useMemo(() => new ToolRuntime(tools, toolProvider, { ttlMs, maxEntries, debounceMs }),
    [tools, toolProvider, view, ttlMs, maxEntries, debounceMs]);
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
  useEffect(() => runtime.update(active, state, { view, rev }, lastTextKey.current),
    [runtime, active, state, view, rev, lastTextKey]);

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
