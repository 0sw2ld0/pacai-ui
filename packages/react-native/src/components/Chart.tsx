import React, { useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import Svg, { G, Line, Path, Polyline, Rect, Text as SvgText } from 'react-native-svg';
import { cellText, textOf } from '../actions.ts';
import type { PacaiComponentProps } from '../types.ts';

export interface ChartSeries { name: string; values: number[] }

/** Las series que se pueden dibujar: las que tienen `values`, con lo que no es número como 0. */
export function seriesOf(value: unknown): ChartSeries[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((s): s is Record<string, unknown> => typeof s === 'object' && s !== null && Array.isArray((s as { values?: unknown }).values))
    .map((s) => ({
      name: textOf(s.name),
      values: (s.values as unknown[]).map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)),
    }));
}

/** La descripción accesible de un gráfico: «Ventas: 6.2, 6.4; Costes: 3, 4». */
export function chartDescription(series: ChartSeries[], labels: string[]): string {
  return series.map((s) => `${s.name}: ${s.values.map((v, i) => (labels[i] ? `${labels[i]} ${v}` : String(v))).join(', ')}`)
    .join('; ');
}

const HEIGHT = 180;
// En la web, el texto de un SVG no hereda la fuente de la página.
const SVG_FONT = Platform.select({ web: 'system-ui, -apple-system, "Segoe UI", sans-serif', default: undefined });
const AXIS = 24;

/**
 * `Chart`: bar, line o pie, con `react-native-svg` y sin más dependencias. El mismo dibujo que la demo web: las
 * barras agrupadas por etiqueta, una línea por serie y la tarta con la primera serie y su leyenda al lado.
 */
export function Chart({ props, screen }: PacaiComponentProps) {
  const { colors, fontFamily } = screen.theme;
  const font = fontFamily ?? SVG_FONT;
  const palette = colors.series.length ? colors.series : [colors.accent];
  const [width, setWidth] = useState(320);
  const series = seriesOf(props.series);
  const labels = (Array.isArray(props.labels) ? props.labels : []).map((l) => cellText(l, screen.strings));
  const kind = props.kind === 'line' || props.kind === 'pie' ? props.kind : 'bar';
  const n = Math.max(labels.length, ...series.map((s) => s.values.length), 1);
  const description = `${screen.strings.chart}. ${chartDescription(series, labels)}`;

  let drawing: React.ReactNode;
  if (kind === 'pie') {
    const values = series[0]?.values ?? [];
    const total = values.reduce((a, b) => a + Math.max(0, b), 0) || 1;
    const r = HEIGHT / 2 - 4;
    const [cx, cy] = [r + 6, HEIGHT / 2 + 4];
    let angle = -Math.PI / 2;
    drawing = values.map((v, i) => {
      const share = Math.max(0, v) / total;
      const end = angle + share * Math.PI * 2;
      const large = end - angle > Math.PI ? 1 : 0;
      // Una porción que es toda la tarta no se puede dibujar con un solo arco: dos medias.
      const d = share >= 0.9999
        ? `M${cx - r},${cy} A${r},${r} 0 1 1 ${cx + r},${cy} A${r},${r} 0 1 1 ${cx - r},${cy} Z`
        : `M${cx},${cy} L${cx + r * Math.cos(angle)},${cy + r * Math.sin(angle)} `
          + `A${r},${r} 0 ${large} 1 ${cx + r * Math.cos(end)},${cy + r * Math.sin(end)} Z`;
      angle = end;
      const color = palette[i % palette.length];
      const lx = cx + r + 16;
      return (
        <G key={i}>
          {share > 0 ? <Path d={d} fill={color} /> : null}
          <Rect x={lx} y={10 + i * 18} width={10} height={10} rx={2} fill={color} />
          <SvgText x={lx + 14} y={19 + i * 18} fontSize={11} fill={colors.muted} fontFamily={font}>
            {`${labels[i] ?? i + 1}: ${v}`}
          </SvgText>
        </G>
      );
    });
  } else {
    const max = Math.max(...series.flatMap((s) => s.values), 1);
    const step = width / n;
    const y = (v: number) => HEIGHT - (Math.max(0, v) / max) * (HEIGHT - 10);
    drawing = (
      <>
        <Line x1={0} y1={HEIGHT} x2={width} y2={HEIGHT} stroke={colors.border} strokeWidth={1} />
        {series.map((s, j) => {
          const color = palette[j % palette.length];
          if (kind === 'line') {
            const points = s.values.map((v, i) => `${step * i + step / 2},${y(v)}`).join(' ');
            return <Polyline key={j} points={points} fill="none" stroke={color} strokeWidth={2.5}
              strokeLinejoin="round" strokeLinecap="round" />;
          }
          const barWidth = (step * 0.7) / series.length;
          return (
            <G key={j}>
              {s.values.map((v, i) => (
                <Rect key={i} x={step * i + step * 0.15 + barWidth * j} y={y(v)} width={barWidth}
                  height={HEIGHT - y(v)} rx={2} fill={color} />
              ))}
            </G>
          );
        })}
        {labels.map((label, i) => (
          <SvgText key={i} x={step * i + step / 2} y={HEIGHT + 16} fontSize={11} fill={colors.muted} textAnchor="middle" fontFamily={font}>
            {label}
          </SvgText>
        ))}
      </>
    );
  }

  return (
    <View
      onLayout={(e) => {
        const w = Math.round(e.nativeEvent.layout.width);
        if (w > 0 && w !== width) setWidth(w);
      }}
      accessible
      accessibilityRole="image"
      accessibilityLabel={description}
    >
      <Svg width={width} height={HEIGHT + AXIS} viewBox={`0 0 ${width} ${HEIGHT + AXIS}`}>
        {drawing}
      </Svg>
      {kind !== 'pie' && (series.length > 1 || (series.length === 1 && series[0].name)) ? (
        <View style={styles.legend}>
          {series.map((s, j) => (
            <View key={j} style={styles.legendItem}>
              <View style={[styles.swatch, { backgroundColor: palette[j % palette.length] }]} />
              <Text style={{ color: colors.muted, fontSize: 12 }}>{s.name}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 4 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  swatch: { width: 10, height: 10, borderRadius: 2 },
});
