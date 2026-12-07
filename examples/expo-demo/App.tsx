import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme, useWindowDimensions, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { PacaiScreen, darkTheme, englishStrings, lightTheme, usePacaiStream } from '@pacai-ui/react-native';
import type { PacaiAction } from '@pacai-ui/react-native';
import type { ScreenState } from '@pacai-ui/lang-core';
import { catalog } from './src/catalog';
import { llmConfig, streamScreen } from './src/llm';
import { EXAMPLES } from './src/screens';

interface LogEntry { id: number; time: string; summary: string; action: PacaiAction }

const SPEEDS = { slow: 2, normal: 6, fast: 24 } as const;
type Speed = keyof typeof SPEEDS;

/** Una respuesta del modelo como la escribiría: una frase y el bloque de la pantalla. */
function answerFor(key: string, source: string) {
  return `Here is the screen.\n\`\`\`pacai-ui-lang view=${key}\n${source}\`\`\`\n`;
}

export default function App() {
  const theme = useColorScheme() === 'dark' ? darkTheme : lightTheme;
  const { colors } = theme;
  const { width } = useWindowDimensions();
  const wide = width >= 900;

  const stream = usePacaiStream(catalog, { fenced: true });
  // push, close y reset no cambian entre dibujos: se pueden usar en efectos sin volver a lanzarlos.
  const { push, close, reset } = stream;
  const [exampleKey, setExampleKey] = useState(EXAMPLES[0].key);
  const [speed, setSpeed] = useState<Speed>('normal');
  const [typed, setTyped] = useState('');
  const [run, setRun] = useState(0);
  const [state, setState] = useState<ScreenState>({});
  const [log, setLog] = useState<LogEntry[]>([]);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const stop = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  };

  /** Empieza una pantalla nueva: el stream, el estado y el texto, desde cero. */
  const restart = useCallback(() => {
    stop();
    reset();
    setTyped('');
    setState({});
    setRun((n) => n + 1);
  }, [reset]);

  /** La pantalla de ejemplo llega carácter a carácter, como la escribiría un modelo. */
  const play = useCallback((key: string, chars: number) => {
    const example = EXAMPLES.find((e) => e.key === key) ?? EXAMPLES[0];
    const answer = answerFor(example.key, example.source);
    restart();
    let at = 0;
    timer.current = setInterval(() => {
      const chunk = answer.slice(at, at + chars);
      at += chars;
      push(chunk);
      setTyped(answer.slice(0, at));
      if (at >= answer.length) {
        stop();
        close();
      }
    }, 16);
  }, [restart, push, close]);

  useEffect(() => {
    play(exampleKey, SPEEDS[speed]);
    return stop;
  }, [exampleKey, speed, play]);

  const onAction = useCallback((action: PacaiAction, summary: string) => {
    const time = new Date().toLocaleTimeString();
    setLog((entries) => [{ id: Date.now(), time, summary, action }, ...entries].slice(0, 30));
    // Lo que tardaría el agente en contestar: mientras, la pantalla desactiva sus controles.
    return new Promise<void>((done) => setTimeout(done, 800));
  }, []);

  const screen = (
    <Panel title="Screen" theme={theme}>
      <PacaiScreen
        key={run}
        nodes={stream.nodes}
        state={state}
        onStateChange={setState}
        onAction={onAction}
        view={exampleKey}
        theme={theme}
        strings={englishStrings}
        placeholders={!stream.done}
      />
      {stream.done && (stream.diagnostics.length > 0 || stream.repairs.length > 0) ? (
        <Text style={[styles.small, { color: colors.muted }]}>
          {[...stream.diagnostics.map((d) => `✗ ${d.message}`), ...stream.repairs.map((r) => `• ${r}`)].join('\n')}
        </Text>
      ) : null}
    </Panel>
  );

  const side = (
    <View style={styles.side}>
      <Panel title={`Actions sent (${log.length})`} theme={theme}>
        {log.length === 0 ? (
          <Text style={[styles.small, { color: colors.muted }]}>Press a button, a row or a list item.</Text>
        ) : log.map((entry) => (
          <View key={entry.id} style={[styles.logEntry, { borderColor: colors.border }]}>
            <Text style={[styles.small, { color: colors.text, fontWeight: '600' }]}>{entry.time} · {entry.summary}</Text>
            <Text style={[styles.mono, { color: colors.muted }]}>{JSON.stringify(entry.action, null, 1)}</Text>
          </View>
        ))}
      </Panel>
      <Panel title="State" theme={theme}>
        <Text style={[styles.mono, { color: colors.muted }]}>{JSON.stringify(state)}</Text>
      </Panel>
      <Panel title={stream.done ? 'Model answer' : 'Model answer (streaming…)'} theme={theme}>
        <Text style={[styles.mono, { color: colors.muted }]}>{typed}</Text>
      </Panel>
      <LlmPanel theme={theme} onStart={restart} push={push} close={close} />
    </View>
  );

  return (
    <View style={[styles.app, { backgroundColor: colors.background }]}>
      <StatusBar style={theme.dark ? 'light' : 'dark'} />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.h1, { color: colors.text }]}>PACAI UI on React Native</Text>
        <Text style={[styles.small, { color: colors.muted }]}>
          Screens written in PACAI UI Lang, drawn while they arrive.
        </Text>
        <View style={styles.row}>
          {EXAMPLES.map((e) => (
            <Chip key={e.key} label={e.title} on={e.key === exampleKey} theme={theme} onPress={() => setExampleKey(e.key)} />
          ))}
        </View>
        <View style={styles.row}>
          {(Object.keys(SPEEDS) as Speed[]).map((s) => (
            <Chip key={s} label={s} on={s === speed} theme={theme} onPress={() => setSpeed(s)} />
          ))}
          <Chip label="Replay ↻" on={false} theme={theme} onPress={() => play(exampleKey, SPEEDS[speed])} />
        </View>
        <View style={wide ? styles.columns : undefined}>
          <View style={wide ? styles.main : undefined}>{screen}</View>
          {side}
        </View>
      </ScrollView>
    </View>
  );
}

/** Pedirle una pantalla a un modelo de verdad (sólo si `src/llm.ts` tiene configuración). */
function LlmPanel({ theme, onStart, push, close }: {
  theme: typeof lightTheme; onStart: () => void; push: (chunk: string) => unknown; close: () => unknown;
}) {
  const config = llmConfig();
  const [request, setRequest] = useState('A table of my open orders with a status filter and a search box');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { colors } = theme;
  if (!config) {
    return (
      <Panel title="Ask a model" theme={theme}>
        <Text style={[styles.small, { color: colors.muted }]}>
          Off. Set EXPO_PUBLIC_PACAI_LLM_URL and EXPO_PUBLIC_PACAI_LLM_MODEL (see src/llm.ts) to stream a screen from a
          real model.
        </Text>
      </Panel>
    );
  }
  const ask = async () => {
    setBusy(true);
    setError('');
    onStart();
    try {
      await streamScreen({ config, catalog, request, onText: (chunk) => { push(chunk); } });
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      close();
      setBusy(false);
    }
  };
  return (
    <Panel title={`Ask a model (${config.model})`} theme={theme}>
      <TextInput value={request} onChangeText={setRequest} multiline accessibilityLabel="What screen do you want?"
        style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.background }]} />
      <Chip label={busy ? 'Streaming…' : 'Generate'} on theme={theme} onPress={busy ? () => undefined : ask} />
      {error ? <Text style={[styles.small, { color: colors.danger }]}>{error}</Text> : null}
    </Panel>
  );
}

function Panel({ title, theme, children }: { title: string; theme: typeof lightTheme; children: React.ReactNode }) {
  return (
    <View style={[styles.panel, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}>
      <Text style={[styles.panelTitle, { color: theme.colors.muted }]}>{title}</Text>
      {children}
    </View>
  );
}

function Chip({ label, on, theme, onPress }: { label: string; on: boolean; theme: typeof lightTheme; onPress: () => void }) {
  const { colors } = theme;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }}
      style={[styles.chip, { borderColor: on ? colors.accent : colors.border, backgroundColor: on ? colors.accent : colors.surface }]}>
      <Text style={{ color: on ? colors.accentText : colors.text, fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // Sin dependencias de más: un margen arriba para la barra de estado en el móvil.
  app: { flex: 1, paddingTop: Platform.OS === 'web' ? 0 : 48 },
  content: { padding: 16, gap: 12, maxWidth: 1280, width: '100%', alignSelf: 'center' },
  h1: { fontSize: 22, fontWeight: '700' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  columns: { flexDirection: 'row', gap: 16, alignItems: 'flex-start' },
  main: { flex: 3 },
  side: { flex: 2, gap: 12, marginTop: 12 },
  panel: { borderWidth: 1, borderRadius: 12, padding: 14, gap: 10 },
  panelTitle: { fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
  small: { fontSize: 13 },
  mono: { fontFamily: 'monospace', fontSize: 11.5 },
  logEntry: { borderTopWidth: 1, paddingTop: 6, gap: 2 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  input: { borderWidth: 1, borderRadius: 8, padding: 8, minHeight: 60, textAlignVertical: 'top' },
});
