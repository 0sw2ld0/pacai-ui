import React, { useMemo } from 'react';
import { Linking, Pressable, StyleSheet, Text, useColorScheme, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { pickTheme, useScreenApi, useScreenTree } from '@pacai-ui/react-shared';
import type { SharedScreenProps, ToolStatusProps } from '@pacai-ui/react-shared';
import { BASE_COMPONENTS } from './components/index.ts';
import { darkTheme, lightTheme } from './theme.ts';

export { resolveProps, MAX_DEPTH } from '@pacai-ui/lang-core';

export interface PacaiScreenProps extends SharedScreenProps {
  style?: StyleProp<ViewStyle>;
}

function openUrl(url: string): void {
  Linking.openURL(url).catch(() => undefined);
}

export function PacaiScreen(props: PacaiScreenProps): React.ReactElement | null {
  const scheme = useColorScheme();
  const theme = useMemo(() => pickTheme(props.theme, scheme, lightTheme, darkTheme), [props.theme, scheme]);
  const api = useScreenApi(props, theme, openUrl);
  const hole = props.placeholders ? <View style={[styles.hole, { backgroundColor: theme.colors.border }]} /> : null;
  const toolStatus = ({ query, mutation, retry }: ToolStatusProps) => {
    const statusStyle = { color: theme.colors.text, fontSize: theme.fontSize.body };
    const errorStyle = { color: theme.colors.danger };
    return <>
      {query?.status === 'loading' || query?.status === 'waiting' ?
        <Text accessibilityLiveRegion="polite" style={statusStyle}>
          {query.status === 'loading' ? 'Cargando…' : 'Esperando datos de consulta…'}
        </Text> : null}
      {query?.status === 'error' && <View>
        <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={errorStyle}>{query.message}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Reintentar consulta" onPress={retry}>
          <Text style={{ color: theme.colors.accent }}>Reintentar consulta</Text>
        </Pressable>
      </View>}
      {mutation?.status === 'loading' ? <Text accessibilityLiveRegion="polite" style={statusStyle}>Guardando…</Text>
        : mutation ? <Text accessibilityRole="alert" accessibilityLiveRegion="assertive"
          style={errorStyle}>{mutation.message}</Text> : null}
    </>;
  };
  const { hasRoot, content } = useScreenTree(api, BASE_COMPONENTS, props.components, hole, toolStatus, {
    fallback: <Text accessibilityRole="alert" accessibilityLiveRegion="assertive"
      style={{ color: theme.colors.danger, fontSize: theme.fontSize.body }}>{api.strings.failed}</Text>,
    view: props.view, onRenderError: props.onRenderError,
  });
  if (!hasRoot) return hole;
  return <View style={props.style} accessibilityLabel={props.accessibilityLabel} accessible={false}>{content}</View>;
}

const styles = StyleSheet.create({
  hole: { height: 18, borderRadius: 6, opacity: 0.45 },
});
