import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { Json } from '@pacai-ui/lang-core';
import { cellText, textOf } from '../actions.ts';
import type { PacaiComponentProps } from '../types.ts';

type Row = Record<string, Json>;

function isRow(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * `Table`: header and rows, with `filter` and `search` applied (`visibleRows`). With `row_press`, each row can be
 * pressed and the action carries the whole row in `item`. If it has rows and the filter hides them all, it says
 * «Sin resultados».
 */
export function Table({ node, props, screen }: PacaiComponentProps) {
  const { colors, fontSize, columnMinWidth } = screen.theme;
  const columns = (Array.isArray(props.columns) ? props.columns : []).filter(isRow)
    .filter((c) => typeof c.key === 'string');
  const rows = Array.isArray(props.rows) ? props.rows : [];
  const visible = screen.visibleRows(node).map((i) => rows[i]).filter(isRow);
  const pressable = node.events?.row_press !== undefined;
  const cell = { minWidth: columnMinWidth, flex: 1, paddingHorizontal: 10, paddingVertical: 8 };

  return (
    <View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.full}>
        <View style={styles.full} accessibilityRole="list">
          <View style={[styles.row, { borderBottomColor: colors.border }]} accessibilityRole="header">
            {columns.map((c, i) => (
              <Text key={i} style={[cell, styles.head, { color: colors.muted }]}>
                {textOf(c.label) || textOf(c.key)}
              </Text>
            ))}
          </View>
          {visible.map((row, r) => {
            const cells = columns.map((c, i) => (
              <Text key={i} style={[cell, { color: colors.text, fontSize: fontSize.body - 1 }]}>
                {cellText(row[c.key as string], screen.strings)}
              </Text>
            ));
            const label = columns.map((c) => `${textOf(c.label) || textOf(c.key)}: ${cellText(row[c.key as string], screen.strings)}`)
              .join(', ');
            if (!pressable) {
              return (
                <View key={r} style={[styles.row, { borderBottomColor: colors.border }]} accessible accessibilityLabel={label}>
                  {cells}
                </View>
              );
            }
            return (
              <Pressable
                key={r}
                onPress={() => screen.emit(node, 'row_press', row)}
                disabled={screen.pending !== null}
                accessibilityRole="button"
                accessibilityLabel={label}
                style={({ pressed }) => [styles.row, { borderBottomColor: colors.border },
                  pressed && { backgroundColor: colors.border }]}
              >
                {cells}
              </Pressable>
            );
          })}
        </View>
      </ScrollView>
      {rows.length && !visible.length ? (
        <Text style={[styles.empty, { color: colors.muted, fontSize: fontSize.caption }]}>{screen.strings.noResults}</Text>
      ) : null}
    </View>
  );
}

/** `List`: items with title and subtitle, with `search`. With `item_press`, the action carries the `id` in `item`. */
export function List({ node, props, screen }: PacaiComponentProps) {
  const { colors, fontSize } = screen.theme;
  const items = Array.isArray(props.items) ? props.items : [];
  const visible = screen.visibleRows(node).map((i) => items[i]).filter(isRow);
  const pressable = node.events?.item_press !== undefined;
  if (items.length && !visible.length) {
    return <Text style={{ color: colors.muted, fontSize: fontSize.caption }}>{screen.strings.noResults}</Text>;
  }
  return (
    <View accessibilityRole="list">
      {visible.map((item, i) => {
        const title = cellText(item.title, screen.strings);
        const subtitle = cellText(item.subtitle, screen.strings);
        const content = (
          <>
            <Text style={{ color: colors.text, fontSize: fontSize.body }}>{title}</Text>
            {subtitle ? <Text style={{ color: colors.muted, fontSize: fontSize.caption }}>{subtitle}</Text> : null}
          </>
        );
        const key = typeof item.id === 'string' ? item.id : String(i);
        const label = [title, subtitle].filter(Boolean).join(', ');
        if (!pressable) {
          return (
            <View key={key} style={[styles.item, { borderBottomColor: colors.border }]} accessible accessibilityLabel={label}>
              {content}
            </View>
          );
        }
        return (
          <Pressable
            key={key}
            onPress={() => screen.emit(node, 'item_press', item.id ?? null, item)}
            disabled={screen.pending !== null}
            accessibilityRole="button"
            accessibilityLabel={label}
            style={({ pressed }) => [styles.item, { borderBottomColor: colors.border },
              pressed && { backgroundColor: colors.border }]}
          >
            {content}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  full: { minWidth: '100%' },
  row: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth * 2 },
  head: { fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.4 },
  empty: { paddingHorizontal: 10, paddingVertical: 8 },
  item: { paddingHorizontal: 10, paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth * 2, gap: 1 },
});
