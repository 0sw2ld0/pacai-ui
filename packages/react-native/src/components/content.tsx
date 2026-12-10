import React, { useState } from 'react';
import { Image as RNImage, ScrollView, StyleSheet, Text as RNText, View } from 'react-native';
import type { TextStyle } from 'react-native';
import { cellText, isSafeImage, textOf } from '../actions.ts';
import type { PacaiComponentProps } from '../types.ts';

/** `Text`: texto plano (nunca markdown ni HTML) con su estilo: body, title, subtitle, caption o muted. */
export function Text({ props, screen }: PacaiComponentProps) {
  const { colors, fontSize, fontFamily } = screen.theme;
  const text = cellText(props.text, screen.strings);
  const kind = typeof props.style === 'string' ? props.style : 'body';
  const look: TextStyle = kind === 'title'
    ? { fontSize: fontSize.title, fontWeight: '700', color: colors.text }
    : kind === 'subtitle'
      ? { fontSize: fontSize.subtitle, fontWeight: '600', color: colors.text }
      : kind === 'caption' || kind === 'muted'
        ? { fontSize: fontSize.caption, color: colors.muted }
        : { fontSize: fontSize.body, color: colors.text };
  return (
    <RNText style={[look, fontFamily ? { fontFamily } : null]}
      accessibilityRole={kind === 'title' || kind === 'subtitle' ? 'header' : 'text'}>
      {text}
    </RNText>
  );
}

/** `Image`: sólo `https:` o `data:image/…`; si no vale (o no se cargan las remotas) se ve su `alt`. */
export function Image({ props, screen }: PacaiComponentProps) {
  const { colors, fontSize, radius } = screen.theme;
  const [ratio, setRatio] = useState<number | null>(null);
  const alt = textOf(props.alt);
  const src = props.src;
  if (!isSafeImage(src) || (!screen.remoteImages && src.startsWith('https:'))) {
    return alt ? <RNText style={{ color: colors.muted, fontSize: fontSize.caption }}>{alt}</RNText> : null;
  }
  return (
    <RNImage
      source={{ uri: src }}
      accessible
      accessibilityRole="image"
      accessibilityLabel={alt || undefined}
      resizeMode="contain"
      onLoad={(e) => {
        const source = (e?.nativeEvent as { source?: { width?: number; height?: number } } | undefined)?.source;
        if (source?.width && source?.height) setRatio(source.width / source.height);
      }}
      style={{ width: '100%', aspectRatio: ratio ?? 16 / 9, borderRadius: radius - 2 }}
    />
  );
}

/** `Code`: un bloque monoespaciado que se desplaza en horizontal. */
export function Code({ props, screen }: PacaiComponentProps) {
  const { colors, monoFontFamily, radius } = screen.theme;
  const language = textOf(props.language);
  return (
    <View style={[styles.code, { backgroundColor: colors.background, borderColor: colors.border, borderRadius: radius - 2 }]}>
      {language ? <RNText style={[styles.language, { color: colors.muted }]}>{language}</RNText> : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <RNText selectable style={{ fontFamily: monoFontFamily, fontSize: 13, color: colors.text }}
          accessibilityLabel={language ? `${language}: ${textOf(props.code)}` : undefined}>
          {textOf(props.code)}
        </RNText>
      </ScrollView>
    </View>
  );
}

/**
 * `Metric` (componente propio de los clientes de AlfalfaCode, `spec/catalogos/metric.json`): la etiqueta pequeña,
 * la cifra grande y la nota debajo, en un recuadro.
 */
export function Metric({ props, screen }: PacaiComponentProps) {
  const { colors, fontSize, radius } = screen.theme;
  const label = cellText(props.label, screen.strings);
  const value = cellText(props.value, screen.strings);
  const detail = cellText(props.detail, screen.strings);
  return (
    <View
      style={[styles.metric, { borderColor: colors.border, borderRadius: radius, backgroundColor: colors.surface }]}
      accessible
      accessibilityLabel={[label, value, detail].filter(Boolean).join(': ')}
    >
      <RNText style={{ fontSize: 12.5, color: colors.muted }}>{label}</RNText>
      <RNText style={[styles.metricValue, { fontSize: fontSize.metric, color: colors.text }]}>{value}</RNText>
      {detail ? <RNText style={{ fontSize: 12.5, color: colors.muted }}>{detail}</RNText> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  code: { borderWidth: StyleSheet.hairlineWidth * 2, paddingHorizontal: 12, paddingVertical: 10, gap: 4 },
  language: { fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.4 },
  metric: { borderWidth: StyleSheet.hairlineWidth * 2, paddingHorizontal: 14, paddingVertical: 12, gap: 2 },
  metricValue: { fontWeight: '600', fontVariant: ['tabular-nums'] },
});
