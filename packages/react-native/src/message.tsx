import React from 'react';
import { StyleSheet, Text, useColorScheme, View } from 'react-native';
import type { Screens } from '@pacai-ui/lang-core';
import { useMessageParts } from '@pacai-ui/react-shared';
import { PacaiScreen } from './PacaiScreen.tsx';
import type { PacaiScreenProps } from './PacaiScreen.tsx';
import { darkTheme, lightTheme } from './theme.ts';

export { parseMessage } from '@pacai-ui/lang-core';
export type { RenderedMessagePart as MessagePart } from '@pacai-ui/lang-core';

export interface PacaiMessageProps extends Omit<PacaiScreenProps, 'nodes' | 'view' | 'rev' | 'state' | 'version' | 'catalog' | 'partial' | 'defaultState'> {
  /** The model's whole message. */
  text: string;
  /** The message id in the conversation. Without it, two messages with the same text (say, two `undo`) apply as one. */
  messageId?: string | number;
  /** The conversation's screens (`new Screens(catalog)`, one per conversation). */
  screens: Screens;
}

/**
 * A rendered model message: its text and its screens, each with its state. Each message is applied to `screens`
 * only once, in the order the messages are rendered.
 */
export function PacaiMessage({ text, messageId, screens, ...screenProps }: PacaiMessageProps) {
  const parts = useMessageParts(text, screens, messageId);
  const scheme = useColorScheme();
  const colors = (screenProps.theme === 'dark' || (screenProps.theme !== 'light' && scheme === 'dark')
    ? darkTheme : lightTheme).colors;
  return (
    <View style={styles.message}>
      {parts.map((part, i) => {
        if (part.type === 'text') return <Text key={i} style={{ color: colors.text, fontSize: 15 }}>{part.text.trim()}</Text>;
        if (part.type === 'error') {
          return <Text key={i} style={{ color: colors.danger, fontSize: 13 }}>{part.errors.join('\n')}</Text>;
        }
        return (
          <PacaiScreen key={`${part.view}-${i}`} {...screenProps} nodes={part.nodes} defaultState={part.state} version={part.version}
            catalog={screens.catalog}
            view={part.view} rev={part.rev} accessibilityLabel={part.alt} />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({ message: { gap: 10 } });
