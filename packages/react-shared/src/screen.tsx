import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { actionsOf, initialState, isVisible, resolveProps, visibleRows, MAX_DEPTH, prepareScreenAction, isSafeUrl } from '@pacai-ui/lang-core';
import type { Catalog, Json, QueryCatalog, LanguageVersion, ScreenState, ToolCacheOptions, ToolProvider, UINode } from '@pacai-ui/lang-core';
import { createTheme, darkTheme, defaultStrings, lightTheme } from './theme.ts';
import type { PacaiStrings, PacaiTheme, PacaiThemeOverride } from './theme.ts';
import type { PacaiAction, PacaiComponents, PacaiScreenApi } from './types.ts';

import { PieceBoundary } from './boundary.tsx';
import type { PacaiRenderError } from './boundary.tsx';
import { useScreenTools } from './tools.ts';
import type { ToolStatusProps } from './tools.ts';

export const CONTAINERS: ReadonlySet<string> = new Set(['Stack', 'Card', 'Form']);

export interface SharedScreenProps {
  /** Los nodos `pacai.ui/1` de la pantalla, como lista o como mapa id → nodo. Se dibuja desde `root`. */
  nodes: UINode[] | Readonly<Record<string, UINode>>;
  version?: LanguageVersion;
  /** Una revisión parcial puede dibujarse, pero todavía no tiene efectos. */
  partial?: boolean;
  /** El catálogo con el que se leyó la pantalla. Sus `queries` dicen qué componentes propios admiten consultas. */
  catalog?: Pick<Catalog, 'tools'> | (Pick<Catalog, 'tools'> & QueryCatalog);
  toolProvider?: ToolProvider;
  /** Cambia esta identidad al cambiar la sesión del proveedor. */
  toolSession?: string | number;
  toolCache?: ToolCacheOptions;
  /** Estado controlado. Sin él, la pantalla guarda el suyo (empezando por `defaultState`). */
  state?: ScreenState;
  defaultState?: ScreenState;
  /** Cada cambio del estado (escribir en un campo, una acción `set`), con el estado entero. */
  onStateChange?: (state: ScreenState) => void;
  /**
   * Un `send`: el `data` de `pacai.ui.action/1` y su resumen legible. Si devuelve una promesa, los controles se
   * desactivan hasta que termine (perfil-ui §5: evita el doble envío).
   */
  onAction?: (action: PacaiAction, summary: string) => void | Promise<unknown>;
  /** Abre un enlace `https:` de `open_url`. El renderer elige cómo abrirlo por defecto. */
  onOpenUrl?: (url: string) => void;
  /**
   * Una pieza falló al dibujarse. En su sitio se ve `strings.failed` y el resto de la pantalla sigue. Si la pieza
   * falla igual al volver a dibujarse, no avisa otra vez.
   */
  onRenderError?: (error: PacaiRenderError) => void;
  /** El nombre de la vista y su revisión, que vuelven en cada acción. */
  view?: string;
  rev?: number;
  /** `light`, `dark`, `auto` (el del sistema, por defecto) o un tema propio (`createTheme`). */
  theme?: 'light' | 'dark' | 'auto' | PacaiTheme | PacaiThemeOverride;
  /** Componentes propios del catálogo de la app (o sustitutos de los base), por nombre. */
  components?: PacaiComponents;
  strings?: Partial<PacaiStrings>;
  /** Un hueco gris donde va un hijo que aún no llegó (útil mientras la pantalla llega por trozos). */
  placeholders?: boolean;
  /** Si se cargan imágenes `https:`. Sin ellas, se ve su `alt`. Por defecto, sí. */
  remoteImages?: boolean;
  /** Etiqueta accesible de la pantalla entera (el `alt` de la vista). */
  accessibilityLabel?: string;
}

function toMap(nodes: SharedScreenProps['nodes']): Record<string, UINode> {
  if (!Array.isArray(nodes)) return nodes as Record<string, UINode>;
  const map: Record<string, UINode> = {};
  for (const node of nodes) if (node && typeof node.id === 'string') map[node.id] = node;
  return map;
}

export function pickTheme(theme: SharedScreenProps['theme'], scheme: string | null | undefined, light = lightTheme, dark = darkTheme): PacaiTheme {
  const system = scheme === 'dark' ? dark : light;
  if (theme === undefined || theme === 'auto') return system;
  if (theme === 'light') return light;
  if (theme === 'dark') return dark;
  if ('colors' in theme && theme.colors && 'series' in theme.colors && 'monoFontFamily' in theme) {
    return theme as PacaiTheme;
  }
  return createTheme(theme as PacaiThemeOverride, system);
}

export function useScreenApi(props: SharedScreenProps, theme: PacaiTheme, openUrl: (url: string) => void): PacaiScreenApi {
  const { nodes, state: controlled, defaultState, onStateChange, onAction, onOpenUrl = openUrl,
    view, rev, strings: stringsProp, remoteImages = true } = props;
  const strings = useMemo(() => ({ ...defaultStrings, ...stringsProp }), [stringsProp]);
  const map = useMemo(() => toMap(nodes), [nodes]);
  const list = useMemo(() => Object.values(map), [map]);

  const [internal, setInternal] = useState<ScreenState>(() => defaultState ?? {});
  const base = controlled ?? internal;
  // Un Select del que depende un `si` empieza en su primera opción (ui_lang.estado_de_si); sin pisar lo que hay.
  const state = useMemo(() => ({ ...initialState(list, base), ...base }), [list, base]);
  const textKey = useRef<string | undefined>(undefined);
  const { runtime, status, active, queryOf } = useScreenTools(props, map, state, textKey);
  const stateRef = useRef(state);
  stateRef.current = state;

  const [pending, setPending] = useState<string | null>(null);
  const pendingRef = useRef<object | null>(null);
  useEffect(() => {
    pendingRef.current = null;
    setPending(null);
  }, [rev]);

  const commit = useCallback((next: ScreenState) => {
    stateRef.current = next;
    if (controlled === undefined) setInternal(next);
    onStateChange?.(next);
  }, [controlled, onStateChange]);

  const run = useCallback((node: UINode, event: string, item: Json | undefined, patch?: ScreenState, fromItem?: Json) => {
    const working: ScreenState = { ...stateRef.current, ...patch };
    let changed = patch !== undefined;
    const spec = node.events?.[event];
    if (patch) {
      const kind = node.props?.kind ?? 'text';
      textKey.current = node.component === 'Input' && (kind === 'text' || kind === 'multiline')
        ? Object.keys(patch)[0] : undefined;
    } else {
      textKey.current = undefined;
    }
    if (spec && typeof spec === 'object' && !Array.isArray(spec) && 'call' in spec) {
      if (event !== 'change' && active.includes(node) && pendingRef.current === null) {
        void runtime.call(node, event, spec, working, fromItem ?? item);
      }
      return;
    }
    for (const action of actionsOf(spec)) {
      if (!action || typeof action !== 'object') continue;
      if ('set' in action && action.set && typeof action.set === 'object') {
        Object.assign(working, action.set);
        changed = true;
      } else if ('open_url' in action) {
        if (isSafeUrl(action.open_url)) onOpenUrl(action.open_url);
      } else if ('send' in action && typeof action.send === 'string') {
        // `change` sólo admite `set` (perfil-ui §5): un send ahí gastaría un turno por tecla.
        if (event === 'change' || pendingRef.current !== null || runtime.getSnapshot().pending !== null) continue;
        const { data, summary } = prepareScreenAction(node, event, action, working, strings, { view, rev, item });
        const result = onAction?.(data, summary);
        if (result && typeof result.then === 'function') {
          const token = {};
          pendingRef.current = token;
          setPending(node.id);
          const finish = () => {
            if (pendingRef.current !== token) return;
            pendingRef.current = null;
            setPending(null);
          };
          result.then(finish, finish);
        }
      }
    }
    if (changed) commit(working);
  }, [active, commit, onAction, onOpenUrl, rev, runtime, strings, view]);

  const api: PacaiScreenApi = useMemo(() => ({
    state,
    nodes: map,
    theme,
    strings,
    pending: pending ?? status.pending,
    remoteImages,
    setValue: (node, name, value) => run(node, 'change', undefined, { [name]: value }),
    emit: (node, event, item, fromItem) => run(node, event, item, undefined, fromItem),
    isVisible: (node) => isVisible(node, state),
    visibleRows: (node) => {
      const query = queryOf(node);
      if (!query) return visibleRows(node, state, map);
      return query.values ? visibleRows({ ...node, props: { ...node.props, ...query.values } }, state, map) : [];
    },
    ...(props.version === '1.1' && { tools: { ...status, partial: props.partial, queryOf, retry: (node: string) => runtime.retry(node) } }),
  }), [state, map, theme, strings, pending, remoteImages, run, props.version, props.partial, runtime, status, queryOf]);

  return api;
}

export function useScreenTree(api: PacaiScreenApi, baseComponents: PacaiComponents, components: PacaiComponents | undefined,
  hole: React.ReactNode, renderToolStatus?: (status: ToolStatusProps) => React.ReactNode,
  failed?: { fallback: React.ReactNode; view?: string; onRenderError?: (error: PacaiRenderError) => void }): { hasRoot: boolean; content: React.ReactNode } {
  const registry = useMemo(() => ({ ...baseComponents, ...components }), [baseComponents, components]);

  const { nodes: map, state } = api;
  const root = map.root;
  if (!root) return { hasRoot: false, content: hole };

  const seen = new Set<string>();
  const renderNode = (node: UINode, depth: number): React.ReactNode => {
    if (depth >= MAX_DEPTH || seen.has(node.id) || !api.isVisible(node)) return null;
    const Component = registry[node.component];
    if (!Object.prototype.hasOwnProperty.call(registry, node.component) || !Component) return null;
    seen.add(node.id);
    const withChildren = CONTAINERS.has(node.component) || (components?.[node.component] !== undefined);
    let children: React.ReactNode[] | undefined;
    if (withChildren && Array.isArray(node.children)) {
      children = [];
      for (const id of node.children) {
        const child = typeof id === 'string' ? map[id] : undefined;
        if (child) {
          const drawn = renderNode(child, depth + 1);
          if (drawn !== null) children.push(<React.Fragment key={id}>{drawn}</React.Fragment>);
        } else if (hole) {
          children.push(<React.Fragment key={`hole-${String(id)}`}>{hole}</React.Fragment>);
        }
      }
    }
    const tool = api.tools?.queryOf(node);
    const query = tool?.status;
    const mutation = api.tools?.mutations[node.id];
    const statusView = query && query.status !== 'ready' || mutation
      ? renderToolStatus?.({ query, mutation, retry: () => api.tools?.retry(node.id) }) : null;
    if (tool && !tool.values) return statusView ?? null;
    const props = { ...resolveProps(node, state), ...tool?.values };
    const partialCall = api.tools?.partial && Object.values(node.events ?? {}).some(
      (action) => action && !Array.isArray(action) && 'call' in action);
    const content = <PieceBoundary deps={[Component, map, state, tool?.values]} fallback={failed?.fallback ?? null}
      onError={(error) => failed?.onRenderError?.({ ...(failed.view !== undefined && { view: failed.view }),
        id: node.id, component: node.component, error })}>
      <Component node={node} props={props} screen={partialCall ? { ...api, pending: '' } : api}>{children}</Component>
    </PieceBoundary>;
    return <>{content}{statusView}</>;
  };

  const content = renderNode(root, 0);
  return { hasRoot: true, content: <>
    {api.tools?.pendingPreviousRevision && renderToolStatus?.({ mutation: { status: 'loading' }, retry: () => undefined })}
    {content}
  </> };
}
