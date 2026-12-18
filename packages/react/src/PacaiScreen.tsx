import { useMemo, useSyncExternalStore } from 'react';
import type { CSSProperties, ReactElement } from 'react';
import { pickTheme, useScreenApi, useScreenTree } from '@pacai-ui/react-shared';
import type { SharedScreenProps, ToolStatusProps } from '@pacai-ui/react-shared';
import { BASE_COMPONENTS } from './components/index.ts';

export interface PacaiScreenProps extends SharedScreenProps {
  style?: CSSProperties;
}

const QUERY = '(prefers-color-scheme: dark)';
function subscribe(listener: () => void) {
  const midLine = typeof window === 'undefined' ? undefined : window.matchMedia?.(QUERY);
  midLine?.addEventListener('change', listener);
  return () => midLine?.removeEventListener('change', listener);
}
function scheme() {
  return typeof window !== 'undefined' && window.matchMedia?.(QUERY).matches ? 'dark' : 'light';
}
function serverScheme() { return 'light'; }

export function useTheme(themeProp: PacaiScreenProps['theme']) {
  const colorScheme = useSyncExternalStore(subscribe, scheme, serverScheme);
  return useMemo(() => pickTheme(themeProp, colorScheme), [themeProp, colorScheme]);
}

function openUrl(url: string) {
  window.open(url, '_blank', 'noopener,noreferrer');
}

export function PacaiScreen(props: PacaiScreenProps): ReactElement | null {
  const theme = useTheme(props.theme);
  const api = useScreenApi(props, theme, openUrl);
  const hole = props.placeholders ? (
    <div aria-hidden="true" style={{ height: 18, borderRadius: 6, opacity: 0.45, background: theme.colors.border }} />
  ) : null;
  const toolStatus = ({ query, mutation, retry }: ToolStatusProps) => <>
    {query?.status === 'loading' || query?.status === 'waiting' ?
      <p role="status">{query.status === 'loading' ? 'Cargando…' : 'Esperando datos de consulta…'}</p> : null}
    {query?.status === 'error' && <div>
      <p role="alert">{query.message}</p><button type="button" onClick={retry}>Reintentar consulta</button>
    </div>}
    {mutation?.status === 'loading' ? <p role="status">Guardando…</p>
      : mutation ? <p role="alert">{mutation.message}</p> : null}
  </>;
  const { hasRoot, content } = useScreenTree(api, BASE_COMPONENTS, props.components, hole, toolStatus, {
    fallback: <p role="alert" style={{ color: theme.colors.danger, margin: 0 }}>{api.strings.failed}</p>,
    view: props.view, onRenderError: props.onRenderError,
  });
  if (!hasRoot) return hole;
  return (
    <div role={props.accessibilityLabel ? 'region' : undefined} aria-label={props.accessibilityLabel}
      style={{ color: theme.colors.text, colorScheme: theme.dark ? 'dark' : 'light',
        fontFamily: theme.fontFamily ?? 'system-ui, sans-serif', fontSize: theme.fontSize.body, ...props.style }}>
      {content}
    </div>
  );
}
