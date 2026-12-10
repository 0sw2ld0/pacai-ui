import React, { useMemo } from 'react';
import { StyleSheet, Text, useColorScheme, View } from 'react-native';
import { Screens, splitMessage } from '@pacai-ui/lang-core';
import type { ScreenState, UINode } from '@pacai-ui/lang-core';
import { PacaiScreen } from './PacaiScreen.tsx';
import type { PacaiScreenProps } from './PacaiScreen.tsx';
import { darkTheme, lightTheme } from './theme.ts';

export type MessagePart =
  | { type: 'text'; text: string }
  | {
    type: 'ui';
    view: string;
    rev: number;
    /** La pantalla entera tras aplicar el bloque (un cambio se mezcla con lo que ya había en `screens`). */
    nodes: Record<string, UINode>;
    state: ScreenState;
    alt?: string;
    errors: string[];
    repairs: string[];
  }
  | { type: 'error'; errors: string[]; repairs: string[] };

/**
 * Un mensaje ya entero del modelo, en sus partes: el texto y cada pantalla. Pasa por `splitMessage` y `Screens`, que
 * guarda las pantallas de la conversación: con el mismo `screens` en cada mensaje, un bloque con un `view=` que ya
 * existe es un cambio sobre esa pantalla.
 */
export function parseMessage(text: string, screens: Screens): MessagePart[] {
  const parts: MessagePart[] = [];
  for (const part of splitMessage(text)) {
    if (part.type === 'text') {
      if (part.text.trim()) parts.push({ type: 'text', text: part.text });
      continue;
    }
    const { data, errors, repairs } = screens.apply(part.attrs, part.lines);
    const current = data ? screens.get(data.view) : undefined;
    if (!data || !current) {
      parts.push({ type: 'error', errors, repairs });
      continue;
    }
    parts.push({
      type: 'ui', view: data.view, rev: current.rev, nodes: { ...current.nodes }, state: { ...current.state },
      ...(data.alt !== undefined && { alt: data.alt }), errors, repairs,
    });
  }
  return parts;
}

export interface PacaiMessageProps extends Omit<PacaiScreenProps, 'nodes' | 'view' | 'rev' | 'state' | 'defaultState'> {
  /** El mensaje entero del modelo. */
  text: string;
  /** Las pantallas de la conversación (`new Screens(catalog)`, una por conversación). */
  screens: Screens;
}

// `parseMessage` cambia `screens` (sube la revisión): cada mensaje se aplica una sola vez, aunque se dibuje muchas.
const parsed = new WeakMap<Screens, Map<string, MessagePart[]>>();

function parseOnce(text: string, screens: Screens): MessagePart[] {
  let cache = parsed.get(screens);
  if (!cache) parsed.set(screens, (cache = new Map()));
  let parts = cache.get(text);
  if (!parts) cache.set(text, (parts = parseMessage(text, screens)));
  return parts;
}

/**
 * Un mensaje del modelo dibujado: su texto y sus pantallas, cada una con su estado. Cada texto se aplica a `screens`
 * una sola vez, en el orden en que se dibujan los mensajes.
 */
export function PacaiMessage({ text, screens, ...screenProps }: PacaiMessageProps) {
  const parts = useMemo(() => parseOnce(text, screens), [text, screens]);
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
          <PacaiScreen key={`${part.view}-${i}`} {...screenProps} nodes={part.nodes} defaultState={part.state}
            view={part.view} rev={part.rev} accessibilityLabel={part.alt} />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({ message: { gap: 10 } });
