import { cellText, textOf } from '@pacai-ui/lang-core';
import type { Json } from '@pacai-ui/lang-core';
import type { PacaiComponentProps, PacaiScreenApi } from '@pacai-ui/react-shared';

function isRow(value: Json): value is Record<string, Json> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function Empty({ screen }: { screen: PacaiScreenApi }) {
  return <p style={{ fontSize: screen.theme.fontSize.caption, color: screen.theme.colors.muted }}>{screen.strings.noResults}</p>;
}

export function Table({ node, props, screen }: PacaiComponentProps) {
  const { colors, columnMinWidth } = screen.theme;
  const columns = Array.isArray(props.columns) ? props.columns.filter(isRow) : [];
  const rows = Array.isArray(props.rows) ? props.rows : [];
  const visible = screen.visibleRows(node).map((index) => rows[index]).filter(isRow);
  const pressable = node.events?.row_press !== undefined;
  const cell = { minWidth: columnMinWidth, padding: '8px 10px', borderBottom: `1px solid ${colors.border}` };
  const label = (column: Record<string, Json>) => textOf(column.label) || textOf(column.key);
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'start' }}>
        <thead><tr>{columns.map((column, i) => <th scope="col" key={i}
          style={{ ...cell, color: colors.muted, textAlign: 'start' }}>{label(column)}</th>)}</tr></thead>
        <tbody>{visible.map((row, r) => {
          const values = columns.map((column) => cellText(row[textOf(column.key)], screen.strings));
          const name = columns.map((column, i) => `${label(column)}: ${values[i]}`).join(', ');
          const activate = pressable && screen.pending === null ? () => screen.emit(node, 'row_press', row) : undefined;
          return <tr key={r} onClick={activate && ((event) => {
            event.stopPropagation();
            activate();
          })} style={activate ? { cursor: 'pointer' } : undefined}>
            {values.map((value, i) => <td key={i} style={cell}>
            {i === 0 && pressable ? <button type="button" aria-label={name} disabled={screen.pending !== null}
              style={{ font: 'inherit', color: colors.accent, background: 'transparent', border: 0, padding: 0,
                textDecoration: 'underline' }}>{value || label(columns[i])}</button> : value}
          </td>)}</tr>;
        })}</tbody>
      </table>
      {rows.length > 0 && visible.length === 0 && <Empty screen={screen} />}
    </div>
  );
}

export function List({ node, props, screen }: PacaiComponentProps) {
  const { colors, fontSize } = screen.theme;
  const items = Array.isArray(props.items) ? props.items : [];
  const visible = screen.visibleRows(node).map((index) => items[index]).filter(isRow);
  if (items.length > 0 && visible.length === 0) return <Empty screen={screen} />;
  const pressable = node.events?.item_press !== undefined;
  return <ul style={{ margin: 0, paddingInlineStart: 24 }}>
    {visible.map((item, i) => {
      const title = cellText(item.title, screen.strings);
      const subtitle = cellText(item.subtitle, screen.strings);
      return <li key={i} style={{ padding: '8px 4px', borderBottom: `1px solid ${colors.border}` }}>
        {pressable ? <button type="button" disabled={screen.pending !== null}
          aria-label={[title, subtitle].filter(Boolean).join(', ') || textOf(item.id)}
          onClick={() => screen.emit(node, 'item_press', item.id ?? null, item)}
          style={{ font: 'inherit', color: colors.accent, background: 'transparent', border: 0, padding: 0,
            textDecoration: 'underline' }}>{title || textOf(item.id)}</button> : title}
        {subtitle && <div style={{ fontSize: fontSize.caption, color: colors.muted }}>{subtitle}</div>}
      </li>;
    })}
  </ul>;
}
