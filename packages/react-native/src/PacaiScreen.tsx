import React, { useMemo } from 'react';
import { Linking, StyleSheet, useColorScheme, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { pickTheme, useScreenApi, useScreenTree } from '@pacai-ui/react-shared';
import type { SharedScreenProps } from '@pacai-ui/react-shared';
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
  const { hasRoot, content } = useScreenTree(api, BASE_COMPONENTS, props.components, hole);
  if (!hasRoot) return hole;
  return <View style={props.style} accessibilityLabel={props.accessibilityLabel} accessible={false}>{content}</View>;
}

const styles = StyleSheet.create({
  hole: { height: 18, borderRadius: 6, opacity: 0.45 },
});
