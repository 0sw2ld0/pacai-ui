import React, { useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { isSafeImage, textOf } from '../actions.ts';
import { withAlpha } from '../theme.ts';
import type { PacaiComponentProps } from '../types.ts';

type Gap = 'none' | 'small' | 'medium' | 'large';

function gapOf(value: unknown): Gap {
  return value === 'none' || value === 'small' || value === 'large' ? value : 'medium';
}

/** `Stack`: vertical (por defecto), horizontal (en fila, salta de línea si no cabe) o grid (tarjetas en columnas). */
export function Stack({ props, children, screen }: PacaiComponentProps) {
  const gap = screen.theme.gap[gapOf(props.gap)];
  const direction = props.direction;
  const items = React.Children.toArray(children);
  if (direction === 'grid') {
    return (
      <View style={[styles.wrap, { gap }]}>
        {items.map((child, i) => (
          <View key={i} style={{ flexGrow: 1, flexBasis: screen.theme.gridMinWidth, minWidth: 0 }}>{child}</View>
        ))}
      </View>
    );
  }
  if (direction === 'horizontal') {
    return (
      <View style={[styles.wrap, styles.center, { gap }]}>
        {items.map((child, i) => <View key={i} style={styles.shrink}>{child}</View>)}
      </View>
    );
  }
  return <View style={{ gap }}>{children}</View>;
}

/**
 * `Card`: imagen, meta, título, subtítulo, etiquetas y un detalle que se despliega con «Ver más» sin llamar al
 * agente. Con `press`, toda la tarjeta se pulsa (los controles de dentro tienen su propio evento).
 */
export function Card({ node, props, children, screen }: PacaiComponentProps) {
  const { colors, fontSize, radius } = screen.theme;
  const [open, setOpen] = useState(false);
  const title = textOf(props.title);
  const subtitle = textOf(props.subtitle);
  const meta = textOf(props.meta);
  const detail = textOf(props.detail);
  const tags = Array.isArray(props.tags) ? props.tags.map(textOf).filter(Boolean).slice(0, 8) : [];
  const image = isSafeImage(props.image) && (screen.remoteImages || !props.image.startsWith('https:'))
    ? props.image : null;
  const pressable = node.events?.press !== undefined;

  const body = (
    <>
      {image ? (
        <Image source={{ uri: image }} style={[styles.cardImage, { borderRadius: radius - 2 }]}
          accessibilityIgnoresInvertColors accessible={false} />
      ) : null}
      {meta ? <Text style={[styles.meta, { color: colors.accent }]}>{meta}</Text> : null}
      {title ? <Text accessibilityRole="header" style={[styles.cardTitle, { color: colors.text, fontSize: fontSize.subtitle }]}>{title}</Text> : null}
      {subtitle ? <Text style={{ color: colors.muted, fontSize: fontSize.caption }}>{subtitle}</Text> : null}
      {tags.length ? (
        <View style={styles.tags}>
          {tags.map((tag, i) => (
            <Text key={i} style={[styles.chip, { backgroundColor: withAlpha(colors.accent, 0.14), color: colors.text }]}>{tag}</Text>
          ))}
        </View>
      ) : null}
      {detail ? (
        <View>
          <Pressable onPress={() => setOpen((o) => !o)} accessibilityRole="button"
            accessibilityState={{ expanded: open }} hitSlop={8}>
            <Text style={{ color: colors.accent, fontWeight: '500', fontSize: fontSize.caption + 0.5 }}>
              {(open ? '▾ ' : '▸ ') + (open ? screen.strings.showLess : screen.strings.showMore)}
            </Text>
          </Pressable>
          {open ? <Text style={{ color: colors.text, marginTop: 6, fontSize: fontSize.caption + 0.5 }}>{detail}</Text> : null}
        </View>
      ) : null}
      {React.Children.count(children) ? <View style={styles.cardChildren}>{children}</View> : null}
    </>
  );
  const frame = [styles.card, { borderColor: colors.border, borderRadius: radius, backgroundColor: colors.surface }];
  if (!pressable) return <View style={frame}>{body}</View>;
  return (
    <Pressable
      style={({ pressed }) => [frame, pressed && { borderColor: colors.accent }]}
      onPress={() => screen.emit(node, 'press')}
      disabled={screen.pending !== null}
      accessibilityRole="button"
      accessibilityLabel={[title, subtitle].filter(Boolean).join(', ') || undefined}
    >
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap' },
  center: { alignItems: 'center' },
  shrink: { flexShrink: 1 },
  card: { borderWidth: StyleSheet.hairlineWidth * 2, padding: 14, gap: 6 },
  cardImage: { width: '100%', aspectRatio: 16 / 9 },
  meta: { fontSize: 12, fontWeight: '600', letterSpacing: 0.3, textTransform: 'uppercase' },
  cardTitle: { fontWeight: '600' },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  chip: { fontSize: 11.5, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, overflow: 'hidden' },
  cardChildren: { gap: 10, marginTop: 4 },
});
