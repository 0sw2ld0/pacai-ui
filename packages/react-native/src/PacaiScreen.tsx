import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, StyleSheet, useColorScheme, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { actionsOf, initialState, isVisible, resolve, visibleRows } from '@pacai-ui/lang-core';
import type { Json, ScreenState, UINode } from '@pacai-ui/lang-core';
import { actionSummary, isSafeUrl, labelOf } from './actions.ts';
import { BASE_COMPONENTS, CONTAINERS } from './components/index.ts';
import { createTheme, darkTheme, defaultStrings, lightTheme } from './theme.ts';
import type { PacaiStrings, PacaiTheme, PacaiThemeOverride } from './theme.ts';
import type { PacaiAction, PacaiComponents, PacaiScreenApi } from './types.ts';

/** Como en el motor y en los demás clientes: más hondo que esto no se dibuja. */
export const MAX_DEPTH = 12;

/** Props que no se leen del estado: no son enlaces aunque lleven `$`. */
const RAW_PROPS = new Set(['si', 'filter', 'search']);

export interface PacaiScreenProps {
  /** Los nodos `pacai.ui/1` de la pantalla, como lista o como mapa id → nodo. Se dibuja desde `root`. */
  nodes: UINode[] | Readonly<Record<string, UINode>>;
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
  /** Abre un enlace `https:` de `open_url`. Por defecto, `Linking.openURL`. Los demás esquemas nunca llegan aquí. */
  onOpenUrl?: (url: string) => void;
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
  style?: StyleProp<ViewStyle>;
}

function toMap(nodes: PacaiScreenProps['nodes']): Record<string, UINode> {
  if (!Array.isArray(nodes)) return nodes as Record<string, UINode>;
  const map: Record<string, UINode> = {};
  for (const node of nodes) if (node && typeof node.id === 'string') map[node.id] = node;
  return map;
}

function pickTheme(theme: PacaiScreenProps['theme'], scheme: string | null | undefined): PacaiTheme {
  const system = scheme === 'dark' ? darkTheme : lightTheme;
  if (theme === undefined || theme === 'auto') return system;
  if (theme === 'light') return lightTheme;
  if (theme === 'dark') return darkTheme;
  if ('colors' in theme && theme.colors && 'series' in theme.colors && 'monoFontFamily' in theme) {
    return theme as PacaiTheme;
  }
  return createTheme(theme as PacaiThemeOverride, system);
}

/** Las props con sus enlaces leídos del estado. */
export function resolveProps(node: UINode, state: ScreenState): Record<string, Json | undefined> {
  const out: Record<string, Json | undefined> = {};
  for (const [key, value] of Object.entries(node.props ?? {})) {
    out[key] = RAW_PROPS.has(key) ? value : resolve(value, state);
  }
  return out;
}

/**
 * Dibuja una pantalla `pacai.ui/1`: desde `root`, con los 12 componentes base, `Metric` y los propios de
 * `components`. Un hijo que aún no llegó no ocupa sitio (o deja un hueco con `placeholders`); un componente que no
 * conoce no se dibuja; un ciclo se corta en el primer nodo repetido. Nunca rompe por una pantalla.
 */
export function PacaiScreen(props: PacaiScreenProps): React.ReactElement | null {
  const {
    nodes, state: controlled, defaultState, onStateChange, onAction, onOpenUrl, view, rev, theme: themeProp,
    components, strings: stringsProp, placeholders = false, remoteImages = true, accessibilityLabel, style,
  } = props;
  const scheme = useColorScheme();
  const theme = useMemo(() => pickTheme(themeProp, scheme), [themeProp, scheme]);
  const strings = useMemo(() => ({ ...defaultStrings, ...stringsProp }), [stringsProp]);
  const map = useMemo(() => toMap(nodes), [nodes]);
  const list = useMemo(() => Object.values(map), [map]);

  const [internal, setInternal] = useState<ScreenState>(() => defaultState ?? {});
  const base = controlled ?? internal;
  // Un Select del que depende un `si` empieza en su primera opción (ui_lang.estado_de_si); sin pisar lo que hay.
  const state = useMemo(() => ({ ...initialState(list, base), ...base }), [list, base]);
  const stateRef = useRef(state);
  stateRef.current = state;

  const [pending, setPending] = useState<string | null>(null);
  const pendingRef = useRef<string | null>(null);
  pendingRef.current = pending;
  useEffect(() => setPending(null), [rev]);

  const commit = useCallback((next: ScreenState) => {
    stateRef.current = next;
    if (controlled === undefined) setInternal(next);
    onStateChange?.(next);
  }, [controlled, onStateChange]);

  const run = useCallback((node: UINode, event: string, item: Json | undefined, patch?: ScreenState) => {
    const working: ScreenState = { ...stateRef.current, ...patch };
    let changed = patch !== undefined;
    const spec = node.events?.[event];
    for (const action of actionsOf(spec)) {
      if (!action || typeof action !== 'object') continue;
      if ('set' in action && action.set && typeof action.set === 'object') {
        Object.assign(working, action.set);
        changed = true;
      } else if ('open_url' in action) {
        if (isSafeUrl(action.open_url)) {
          if (onOpenUrl) onOpenUrl(action.open_url);
          else Linking.openURL(action.open_url).catch(() => undefined);
        }
      } else if ('send' in action && typeof action.send === 'string') {
        // `change` sólo admite `set` (perfil-ui §5): un send ahí gastaría un turno por tecla.
        if (event === 'change' || pendingRef.current !== null) continue;
        const keys = Array.isArray(action.with) ? action.with : Object.keys(working);
        const values: Record<string, Json> = {};
        for (const key of keys) values[key] = working[key] ?? null;
        const data: PacaiAction = {
          ...(view !== undefined && { view }), ...(rev !== undefined && { rev }),
          node: node.id, event, name: action.send, values, ...(item !== undefined && { item }),
        };
        const summary = actionSummary(data, labelOf(resolveProps(node, working)), strings);
        const result = onAction?.(data, summary);
        if (result && typeof (result as Promise<unknown>).then === 'function') {
          pendingRef.current = node.id;
          setPending(node.id);
          (result as Promise<unknown>).then(
            () => setPending((p) => (p === node.id ? null : p)),
            () => setPending((p) => (p === node.id ? null : p)),
          );
        }
      }
    }
    if (changed) commit(working);
  }, [commit, onAction, onOpenUrl, rev, strings, view]);

  const api: PacaiScreenApi = useMemo(() => ({
    state,
    nodes: map,
    theme,
    strings,
    pending,
    remoteImages,
    setValue: (node, name, value) => run(node, 'change', undefined, { [name]: value }),
    emit: (node, event, item) => run(node, event, item),
    isVisible: (node) => isVisible(node, state),
    visibleRows: (node) => visibleRows(node, state, map),
  }), [state, map, theme, strings, pending, remoteImages, run]);

  const registry = useMemo(() => ({ ...BASE_COMPONENTS, ...components }), [components]);

  const root = map.root;
  if (!root) return placeholders ? <View style={[styles.hole, { backgroundColor: theme.colors.border }]} /> : null;

  const seen = new Set<string>();
  const renderNode = (node: UINode, depth: number): React.ReactNode => {
    if (depth >= MAX_DEPTH || seen.has(node.id) || !isVisible(node, state)) return null;
    const Component = registry[node.component];
    if (!Component) return null;                 // fuera del catálogo: no se dibuja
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
        } else if (placeholders) {
          children.push(<View key={`hole-${String(id)}`} style={[styles.hole, { backgroundColor: theme.colors.border }]} />);
        }
      }
    }
    return (
      <Component node={node} props={resolveProps(node, state)} screen={api}>
        {children}
      </Component>
    );
  };

  return (
    <View style={style} accessibilityLabel={accessibilityLabel} accessible={false}>
      {renderNode(root, 0)}
    </View>
  );
}

const styles = StyleSheet.create({
  hole: { height: 18, borderRadius: 6, opacity: 0.45 },
});
